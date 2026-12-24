use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::sync::Arc;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::{Json, Router, routing::get};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tempfile::TempDir;
use tokio::net::TcpListener;
use tower::ServiceExt;

use aipa_broker::config::{BrokerConfig, SecurityProfile, is_loopback_bind};
use aipa_broker::notifications::format_notification_message;
use aipa_broker::security::{
    AuditEntry, append_audit_log, hash_token, resolve_safe_workspace, verify_token_digest,
};
use aipa_broker::setup_wizard::{SetupAnswers, detect_environment, write_setup_bundle};
use aipa_broker::{AppState, build_router, build_rustls_config};

fn test_config(
    profile: SecurityProfile,
    workspace: PathBuf,
    raw_token: &str,
    audit_path: PathBuf,
) -> BrokerConfig {
    let tracker = match profile {
        SecurityProfile::EnterpriseSafe => "none".to_string(),
        SecurityProfile::Personal => "local_markdown".to_string(),
    };

    BrokerConfig {
        profile,
        agent_provider: "copilot".to_string(),
        tracker_provider: tracker,
        allowed_workspaces: vec![workspace],
        bind_addr: "127.0.0.1:0".to_string(),
        token_hash: hash_token(raw_token),
        copilot_bridge_url: "http://127.0.0.1:8766".to_string(),
        copilot_bridge_secret: "test-bridge-secret".to_string(),
        audit_log_path: audit_path,
        ..BrokerConfig::default()
    }
}

#[test]
fn revoke_device_requires_stopped_broker_state() {
    let dir = TempDir::new().expect("create tempdir");
    let config_path = dir.path().join("aipa.toml");
    let config = BrokerConfig {
        audit_log_path: dir.path().join("audit.jsonl"),
        ..BrokerConfig::default()
    };
    fs::write(&config_path, toml::to_string(&config).expect("config")).expect("write config");
    let devices_path = dir.path().join("approved_devices.json");
    let devices = json!({
        "test-device": {
            "device_id": "test-device",
            "public_key": "test-key",
            "registered_at": "2026-01-01T00:00:00Z"
        }
    });
    fs::write(&devices_path, devices.to_string()).expect("write devices");

    let run_revoke = || {
        Command::new(env!("CARGO_BIN_EXE_aipa-broker"))
            .env_clear()
            .env("AIPA_CONFIG", &config_path)
            .current_dir(dir.path())
            .args(["revoke-device", "test-device"])
            .output()
            .expect("run revoke")
    };
    let lock = aipa_broker::approval_auth::lock_broker_state(dir.path()).expect("lock state");
    let denied = run_revoke();
    assert!(!denied.status.success());
    assert!(String::from_utf8_lossy(&denied.stderr).contains("stop the broker first"));
    let unchanged: Value =
        serde_json::from_slice(&fs::read(&devices_path).expect("read devices")).expect("json");
    assert!(unchanged.get("test-device").is_some());

    drop(lock);
    assert!(run_revoke().status.success());
    let revoked: Value =
        serde_json::from_slice(&fs::read(&devices_path).expect("read devices")).expect("json");
    assert!(revoked.get("test-device").is_none());
}

#[test]
fn resolve_safe_workspace_allows_existing_file_and_new_leaf_inside_root() {
    let allowed = TempDir::new().expect("create allowed tempdir");
    let existing = allowed.path().join("src");
    fs::create_dir_all(&existing).expect("create src dir");
    let existing_file = existing.join("main.rs");
    fs::write(&existing_file, "fn main() {}").expect("write file");

    let roots = vec![allowed.path().to_path_buf()];

    let resolved_existing = resolve_safe_workspace(&roots, &existing_file)
        .expect("existing file inside allowed root should succeed");
    assert_eq!(
        resolved_existing,
        fs::canonicalize(&existing_file).expect("canonical existing file")
    );

    let new_leaf = existing.join("new_module.rs");
    let resolved_leaf = resolve_safe_workspace(&roots, &new_leaf)
        .expect("non-existent leaf inside existing parent should succeed");
    assert_eq!(
        resolved_leaf,
        fs::canonicalize(&existing)
            .expect("canonical parent")
            .join("new_module.rs")
    );
}

#[test]
fn resolve_safe_workspace_rejects_traversal_and_symlinks_outside_allowed_roots() {
    let allowed = TempDir::new().expect("create allowed tempdir");
    let outside = TempDir::new().expect("create outside tempdir");

    let secret_file = outside.path().join("secret.txt");
    fs::write(&secret_file, "top-secret").expect("write secret file");

    let roots = vec![allowed.path().to_path_buf()];

    // Direct path outside allowed root
    assert!(resolve_safe_workspace(&roots, &secret_file).is_err());

    // Parent traversal escaping allowed root
    let traversal = allowed
        .path()
        .join("..")
        .join(outside.path().file_name().expect("outside dir name"))
        .join("secret.txt");
    assert!(resolve_safe_workspace(&roots, &traversal).is_err());

    // Symlink inside allowed root pointing outside
    #[cfg(unix)]
    {
        let escape_dir_link = allowed.path().join("escape_dir");
        std::os::unix::fs::symlink(outside.path(), &escape_dir_link)
            .expect("create symlink to outside dir");

        let via_symlink_existing = escape_dir_link.join("secret.txt");
        assert!(resolve_safe_workspace(&roots, &via_symlink_existing).is_err());

        let via_symlink_new_leaf = escape_dir_link.join("new_leak.txt");
        assert!(resolve_safe_workspace(&roots, &via_symlink_new_leaf).is_err());

        let dangling_link = allowed.path().join("dangling");
        std::os::unix::fs::symlink(outside.path().join("missing.txt"), &dangling_link)
            .expect("create dangling symlink");
        assert!(resolve_safe_workspace(&roots, &dangling_link).is_err());
    }

    // Empty allowed workspaces fails closed
    assert!(resolve_safe_workspace(&[], &allowed.path().join("any.txt")).is_err());
}

#[test]
fn enterprise_safe_notification_strips_paths_and_secrets() {
    let msg = format_notification_message(
        SecurityProfile::EnterpriseSafe,
        "Session 1",
        "Editing src/secrets.rs with key ABC",
    );

    assert!(!msg.is_empty());
    assert!(!msg.contains("src/secrets.rs"));
    assert!(!msg.contains("ABC"));
    assert!(!msg.contains("Editing"));

    let repo_label_msg = format_notification_message(
        SecurityProfile::EnterpriseSafe,
        "org/private-repo",
        "Running dangerous command",
    );
    assert!(!repo_label_msg.contains("private-repo"));
    assert!(!repo_label_msg.contains("Running dangerous command"));
}

#[test]
fn personal_notification_retains_concise_detail() {
    let msg =
        format_notification_message(SecurityProfile::Personal, "Session 1", "Editing src/app.ts");

    assert!(msg.contains("Session 1"));
    assert!(msg.contains("Editing src/app.ts"));
}

#[tokio::test]
async fn health_is_open_and_capabilities_requires_valid_token() {
    let workspace = TempDir::new().expect("create workspace tempdir");
    let audit_path = workspace.path().join("audit.jsonl");
    let token = "aipa-test-token-value";
    let state = Arc::new(AppState::new(test_config(
        SecurityProfile::EnterpriseSafe,
        workspace.path().to_path_buf(),
        token,
        audit_path,
    )));
    let app = build_router(state);

    // /health is unauthenticated
    let health_res = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/health")
                .body(Body::empty())
                .expect("build health request"),
        )
        .await
        .expect("health response");
    assert_eq!(health_res.status(), StatusCode::OK);
    let health_bytes = health_res
        .into_body()
        .collect()
        .await
        .expect("collect health body")
        .to_bytes();
    let health_json: Value = serde_json::from_slice(&health_bytes).expect("parse health json");
    assert_eq!(health_json["status"], "ok");

    // /v1/capabilities without token -> 401
    let unauth_res = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/v1/capabilities")
                .body(Body::empty())
                .expect("build unauth request"),
        )
        .await
        .expect("unauth response");
    assert_eq!(unauth_res.status(), StatusCode::UNAUTHORIZED);

    // /v1/capabilities with wrong token -> 401
    let wrong_res = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/v1/capabilities")
                .header("X-Aipa-Token", "wrong-token")
                .body(Body::empty())
                .expect("build wrong token request"),
        )
        .await
        .expect("wrong token response");
    assert_eq!(wrong_res.status(), StatusCode::UNAUTHORIZED);

    // /v1/capabilities with valid token -> 200 JSON
    let ok_res = app
        .oneshot(
            Request::builder()
                .uri("/v1/capabilities")
                .header("X-Aipa-Token", token)
                .body(Body::empty())
                .expect("build valid request"),
        )
        .await
        .expect("valid response");
    assert_eq!(ok_res.status(), StatusCode::OK);

    let ok_bytes = ok_res
        .into_body()
        .collect()
        .await
        .expect("collect capabilities body")
        .to_bytes();
    let cap_json: Value = serde_json::from_slice(&ok_bytes).expect("parse capabilities json");
    assert_eq!(cap_json["profile"], "enterprise_safe");
    assert_eq!(cap_json["agent_provider"], "copilot");
    assert_eq!(cap_json["tracker_provider"], "none");
    assert_eq!(cap_json["agent_connected"], false);
    assert_eq!(cap_json["features"]["voice"], true);
    assert_eq!(cap_json["features"]["trackers"], false);
    assert_eq!(cap_json["features"]["enterprise_safe"], true);
}

#[tokio::test]
async fn capabilities_reflects_personal_profile_with_trackers() {
    let workspace = TempDir::new().expect("create workspace tempdir");
    let audit_path = workspace.path().join("audit.jsonl");
    let token = "personal-token";
    let state = Arc::new(AppState::new(test_config(
        SecurityProfile::Personal,
        workspace.path().to_path_buf(),
        token,
        audit_path,
    )));
    let app = build_router(state);

    let res = app
        .oneshot(
            Request::builder()
                .uri("/v1/capabilities")
                .header("X-Aipa-Token", token)
                .body(Body::empty())
                .expect("build personal capabilities request"),
        )
        .await
        .expect("personal capabilities response");
    assert_eq!(res.status(), StatusCode::OK);

    let bytes = res
        .into_body()
        .collect()
        .await
        .expect("collect body")
        .to_bytes();
    let cap_json: Value = serde_json::from_slice(&bytes).expect("parse json");
    assert_eq!(cap_json["profile"], "personal");
    assert_eq!(cap_json["tracker_provider"], "local_markdown");
    assert_eq!(cap_json["features"]["voice"], true);
    assert_eq!(cap_json["features"]["trackers"], true);
    assert_eq!(cap_json["features"]["enterprise_safe"], false);
}

#[test]
fn audit_log_appends_jsonl_entries() {
    let dir = TempDir::new().expect("create tempdir");
    let audit_path = dir.path().join("audit.jsonl");

    let entry1 = AuditEntry::new("device-1", "capabilities_read", "allowed");
    let entry2 = AuditEntry::new("device-1", "workspace_access", "denied");

    append_audit_log(&audit_path, &entry1).expect("append entry1");
    append_audit_log(&audit_path, &entry2).expect("append entry2");

    let content = fs::read_to_string(&audit_path).expect("read audit log");
    let lines: Vec<&str> = content.lines().collect();
    assert_eq!(lines.len(), 2);

    let parsed1: Value = serde_json::from_str(lines[0]).expect("parse line 1");
    let parsed2: Value = serde_json::from_str(lines[1]).expect("parse line 2");
    assert_eq!(parsed1["device_id"], "device-1");
    assert_eq!(parsed1["action"], "capabilities_read");
    assert_eq!(parsed1["outcome"], "allowed");
    assert_eq!(parsed2["outcome"], "denied");
    assert!(parsed1["timestamp"].as_str().is_some_and(|s| !s.is_empty()));
}

#[test]
fn verify_token_digest_normalizes_whitespace_and_uppercase_hex() {
    let raw = "aipa_secret_token_value";
    let digest_upper = format!("  {}\n", hash_token(raw).to_ascii_uppercase());
    assert!(verify_token_digest(raw, &digest_upper));
    assert!(!verify_token_digest("wrong-token", &digest_upper));
}

#[test]
fn validate_transport_security_enforces_tls_on_non_loopback_enterprise_safe() {
    let temp = TempDir::new().expect("tempdir");
    let cert_path = temp.path().join("cert.pem");
    let key_path = temp.path().join("key.pem");
    fs::write(&cert_path, "cert").expect("write cert");
    fs::write(&key_path, "key").expect("write key");

    assert!(is_loopback_bind("127.0.0.1:8765"));
    assert!(is_loopback_bind("localhost:8765"));
    assert!(is_loopback_bind("[::1]:8765"));
    assert!(!is_loopback_bind("0.0.0.0:8765"));
    assert!(!is_loopback_bind("192.168.1.50:8765"));

    // enterprise_safe + 0.0.0.0 without TLS -> rejected
    let non_loopback_no_tls = BrokerConfig {
        profile: SecurityProfile::EnterpriseSafe,
        bind_addr: "0.0.0.0:8765".to_string(),
        ..BrokerConfig::default()
    };
    assert!(non_loopback_no_tls.validate_transport_security().is_err());

    // enterprise_safe + LAN IP without TLS -> rejected
    let lan_no_tls = BrokerConfig {
        profile: SecurityProfile::EnterpriseSafe,
        bind_addr: "192.168.1.50:8765".to_string(),
        ..BrokerConfig::default()
    };
    assert!(lan_no_tls.validate_transport_security().is_err());

    // enterprise_safe + loopback without TLS -> allowed
    let loopback_no_tls = BrokerConfig {
        profile: SecurityProfile::EnterpriseSafe,
        bind_addr: "127.0.0.1:8765".to_string(),
        ..BrokerConfig::default()
    };
    assert!(loopback_no_tls.validate_transport_security().is_ok());

    // enterprise_safe + 0.0.0.0 with both TLS files existing -> allowed
    let non_loopback_with_tls = BrokerConfig {
        profile: SecurityProfile::EnterpriseSafe,
        bind_addr: "0.0.0.0:8765".to_string(),
        tls_cert_path: Some(cert_path.clone()),
        tls_key_path: Some(key_path),
        ..BrokerConfig::default()
    };
    assert!(non_loopback_with_tls.validate_transport_security().is_ok());

    // enterprise_safe + missing TLS file -> rejected
    let missing_tls = BrokerConfig {
        profile: SecurityProfile::EnterpriseSafe,
        bind_addr: "0.0.0.0:8765".to_string(),
        tls_cert_path: Some(temp.path().join("missing-cert.pem")),
        tls_key_path: Some(temp.path().join("missing-key.pem")),
        ..BrokerConfig::default()
    };
    assert!(missing_tls.validate_transport_security().is_err());

    // partial TLS config -> rejected
    let partial_tls = BrokerConfig {
        profile: SecurityProfile::EnterpriseSafe,
        bind_addr: "127.0.0.1:8765".to_string(),
        tls_cert_path: Some(cert_path),
        tls_key_path: None,
        ..BrokerConfig::default()
    };
    assert!(partial_tls.validate_transport_security().is_err());

    // personal + 0.0.0.0 without TLS -> allowed
    let personal_no_tls = BrokerConfig {
        profile: SecurityProfile::Personal,
        bind_addr: "0.0.0.0:8765".to_string(),
        ..BrokerConfig::default()
    };
    assert!(personal_no_tls.validate_transport_security().is_ok());
}

#[tokio::test]
async fn rustls_https_listener_completes_real_tls_handshake_and_serves_capabilities() {
    let report = detect_environment();
    if !report.openssl.available {
        return;
    }

    let output = TempDir::new().expect("output tempdir");
    let workspace = TempDir::new().expect("workspace tempdir");

    let answers = SetupAnswers {
        profile: SecurityProfile::EnterpriseSafe,
        agent_provider: "copilot".to_string(),
        tracker_provider: "none".to_string(),
        workspaces: vec![workspace.path().to_path_buf()],
        bind_addr: "127.0.0.1:0".to_string(),
        network_mode: "lan_tls".to_string(),
        public_host: Some("127.0.0.1".to_string()),
        ntfy_topic: None,
        whisper_model_path: None,
        agent_workspaces: Default::default(),
    };

    let outcome = write_setup_bundle(output.path(), &answers).expect("write lan_tls bundle");
    let cert_path = outcome.tls_cert_path.expect("tls cert path");
    let key_path = outcome.tls_key_path.expect("tls key path");

    let mut cfg = BrokerConfig::from_toml_file(&outcome.config_path).expect("load config");
    cfg.audit_log_path = output.path().join("audit.jsonl");
    cfg.validate_transport_security()
        .expect("transport security should pass with generated cert/key");

    let tls_config = build_rustls_config(&cert_path, &key_path)
        .await
        .expect("build rustls config");

    let std_listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind ephemeral port");
    let bound_addr = std_listener.local_addr().expect("local addr");
    drop(std_listener);

    let app = build_router(Arc::new(AppState::new(cfg)));
    let handle = axum_server::Handle::new();
    let server_handle = handle.clone();
    tokio::spawn(async move {
        let _ = axum_server::bind_rustls(bound_addr, tls_config)
            .handle(server_handle)
            .serve(app.into_make_service())
            .await;
    });

    let cert_pem = fs::read(&cert_path).expect("read cert pem");
    let root_cert = reqwest::Certificate::from_pem(&cert_pem).expect("parse cert pem");
    let client = reqwest::Client::builder()
        .add_root_certificate(root_cert)
        .build()
        .expect("build tls client");

    // Wait briefly for server socket to listen and complete real TLS handshake with SAN IP:127.0.0.1
    let mut cap_resp = None;
    for _ in 0..20 {
        if let Ok(resp) = client
            .get(format!("https://{bound_addr}/v1/capabilities"))
            .header("X-Aipa-Token", &outcome.raw_token)
            .send()
            .await
        {
            cap_resp = Some(resp);
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
    }

    let resp = cap_resp.expect("TLS request should succeed against rustls server");
    assert_eq!(resp.status(), StatusCode::OK);
    let json: Value = resp.json().await.expect("parse json");
    assert_eq!(json["profile"], "enterprise_safe");

    // Verify DNS:localhost SAN also validates cleanly
    let localhost_health = client
        .get(format!("https://localhost:{}/health", bound_addr.port()))
        .send()
        .await
        .expect("localhost TLS handshake should succeed via DNS:localhost SAN");
    assert_eq!(localhost_health.status(), StatusCode::OK);

    // Plaintext HTTP against TLS port must fail
    let plain_client = reqwest::Client::new();
    assert!(
        plain_client
            .get(format!("http://{bound_addr}/health"))
            .send()
            .await
            .is_err()
    );

    handle.shutdown();
}

#[test]
fn apply_env_with_parses_tls_cert_and_key_paths() {
    let mut cfg = BrokerConfig::default();
    assert!(cfg.tls_cert_path.is_none());
    assert!(cfg.tls_key_path.is_none());

    cfg.apply_env_with(|key| match key {
        "AIPA_TLS_CERT_PATH" => Some(" /etc/aipa/tls-cert.pem ".to_string()),
        "AIPA_TLS_KEY_PATH" => Some("/etc/aipa/tls-key.pem".to_string()),
        "AIPA_BIND_ADDR" => Some("0.0.0.0:9443".to_string()),
        _ => None,
    })
    .expect("apply env overrides");

    assert_eq!(
        cfg.tls_cert_path,
        Some(PathBuf::from("/etc/aipa/tls-cert.pem"))
    );
    assert_eq!(
        cfg.tls_key_path,
        Some(PathBuf::from("/etc/aipa/tls-key.pem"))
    );
    assert_eq!(cfg.bind_addr, "0.0.0.0:9443");
}

#[tokio::test]
async fn enterprise_safe_copilot_blocks_local_artifacts_and_hardens_attachment_headers() {
    let dir = TempDir::new().expect("create tempdir");
    let token = "sec-hardening-token";
    let mut cfg = test_config(
        SecurityProfile::EnterpriseSafe,
        dir.path().to_path_buf(),
        token,
        dir.path().join("audit.jsonl"),
    );
    cfg.agent_provider = "copilot".to_string();
    let workspace = dir.path().to_string_lossy().into_owned();
    let sessions = json!({
        "sessions": [
            { "id": "sess-1", "workspace": workspace.clone(), "status": "idle" },
            { "id": "sess-sec-att", "workspace": workspace, "status": "idle" }
        ]
    });
    let bridge = Router::new().route(
        "/bridge/sessions",
        get(move || {
            let sessions = sessions.clone();
            async move { Json(sessions) }
        }),
    );
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind mock bridge");
    let bridge_addr = listener.local_addr().expect("mock bridge address");
    tokio::spawn(async move {
        let _ = axum::serve(listener, bridge).await;
    });
    cfg.copilot_bridge_url = format!("http://{bridge_addr}");

    let app = build_router(Arc::new(AppState::new(cfg)));

    let art_list = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/v1/agents/sessions/sess-1/artifacts")
                .header("X-Aipa-Token", token)
                .body(Body::empty())
                .expect("build artifacts list req"),
        )
        .await
        .expect("artifacts list resp");
    assert_eq!(art_list.status(), StatusCode::OK);
    let art_json = serde_json::from_slice::<Value>(
        &art_list
            .into_body()
            .collect()
            .await
            .expect("collect")
            .to_bytes(),
    )
    .expect("json");
    assert_eq!(art_json["artifacts"], Value::Array(Vec::new()));

    let art_read = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/v1/agents/sessions/sess-1/artifacts/PLAN.md")
                .header("X-Aipa-Token", token)
                .body(Body::empty())
                .expect("build artifact read req"),
        )
        .await
        .expect("artifact read resp");
    assert_eq!(art_read.status(), StatusCode::FORBIDDEN);

    let boundary = "----AipaSecBoundary";
    let body = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"note.txt\"\r\nContent-Type: text/plain\r\n\r\nhello\r\n--{boundary}--\r\n"
    );
    let up_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/agents/sessions/sess-sec-att/attachments")
                .header("X-Aipa-Token", token)
                .header(
                    "Content-Type",
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .body(Body::from(body))
                .expect("build upload"),
        )
        .await
        .expect("upload resp");
    assert_eq!(up_res.status(), StatusCode::CREATED);
    let saved: Value = serde_json::from_slice(
        &up_res
            .into_body()
            .collect()
            .await
            .expect("collect")
            .to_bytes(),
    )
    .expect("saved json");
    let url = saved["url"].as_str().expect("attachment url").to_string();

    let dl_res = app
        .oneshot(
            Request::builder()
                .uri(&url)
                .header("X-Aipa-Token", token)
                .body(Body::empty())
                .expect("build download"),
        )
        .await
        .expect("download resp");
    assert_eq!(dl_res.status(), StatusCode::OK);
    assert_eq!(
        dl_res
            .headers()
            .get("x-content-type-options")
            .and_then(|v| v.to_str().ok()),
        Some("nosniff")
    );
    assert_eq!(
        dl_res
            .headers()
            .get("content-security-policy")
            .and_then(|v| v.to_str().ok()),
        Some("default-src 'none'; sandbox")
    );
}
