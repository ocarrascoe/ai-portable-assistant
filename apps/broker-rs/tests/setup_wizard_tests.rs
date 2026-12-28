use std::fs;
use std::io::Write;
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::Arc;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::Value;
use tempfile::TempDir;
use tower::ServiceExt;

use aipa_broker::config::{BrokerConfig, SecurityProfile};
use aipa_broker::security::verify_token_digest;
use aipa_broker::session_extras::{
    load_conversation_models, load_session_annotations, read_session_attachment,
    save_conversation_model, save_session_annotation, save_session_attachment,
};
use aipa_broker::setup_wizard::{
    SetupAnswers, detect_environment, detect_whisper_model_in_home, run_setup_cli,
    write_setup_bundle,
};
use aipa_broker::{AppState, build_router};

#[test]
fn write_setup_bundle_enterprise_safe_copilot_jira_succeeds_with_0600_env() {
    let output = TempDir::new().expect("create output tempdir");
    let workspace = TempDir::new().expect("create workspace tempdir");

    let answers = SetupAnswers {
        profile: SecurityProfile::EnterpriseSafe,
        agent_provider: "github-copilot".to_string(),
        tracker_provider: "jira".to_string(),
        workspaces: vec![workspace.path().to_path_buf()],
        bind_addr: "127.0.0.1:8765".to_string(),
        network_mode: "loopback".to_string(),
        public_host: None,
        ntfy_topic: None,
        whisper_model_path: None,
        agent_workspaces: Default::default(),
    };

    let outcome =
        write_setup_bundle(output.path(), &answers).expect("write enterprise setup bundle");

    assert!(outcome.config_path.exists());
    assert!(outcome.env_path.exists());
    assert!(outcome.tls_cert_path.is_none());
    assert!(outcome.tls_key_path.is_none());

    let parsed =
        BrokerConfig::from_toml_file(&outcome.config_path).expect("parse generated aipa.toml");
    assert_eq!(parsed.profile, SecurityProfile::EnterpriseSafe);
    assert_eq!(parsed.agent_provider, "copilot");
    assert_eq!(parsed.tracker_provider, "jira");
    assert_eq!(parsed.bind_addr, "127.0.0.1:8765");
    let state_dir = parsed.state_dir.as_ref().expect("dedicated profile state");
    assert_eq!(parsed.audit_log_path, state_dir.join("audit.jsonl"));
    assert_eq!(
        parsed.local_roadmap_path,
        BrokerConfig::default().local_roadmap_path
    );
    parsed.validate_agents().expect("generated config is valid");
    assert_eq!(
        parsed.allowed_workspaces,
        vec![fs::canonicalize(workspace.path()).expect("canonicalize workspace")]
    );
    assert_eq!(parsed.token_hash, outcome.token_hash);
    assert!(verify_token_digest(&outcome.raw_token, &parsed.token_hash));

    // Raw token and bridge secret must never be written into aipa.toml
    let toml_raw = fs::read_to_string(&outcome.config_path).expect("read aipa.toml");
    assert!(!toml_raw.contains(&outcome.raw_token));
    assert!(!toml_raw.contains(&outcome.bridge_secret));

    // Verify .env restrictive permissions and contents
    #[cfg(unix)]
    {
        let mode = fs::metadata(&outcome.env_path)
            .expect("env metadata")
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(mode, 0o600);
    }

    let env_raw = fs::read_to_string(&outcome.env_path).expect("read .env");
    assert!(env_raw.contains("AIPA_SECURITY_PROFILE='enterprise_safe'"));
    assert!(env_raw.contains("AIPA_AGENT_PROVIDER='copilot'"));
    assert!(env_raw.contains("AIPA_TRACKER_PROVIDER='jira'"));
    assert!(env_raw.contains("AIPA_STATE_DIR="));
    assert!(env_raw.contains("AIPA_AUDIT_LOG_PATH="));
    assert!(env_raw.contains(&format!("AIPA_TOKEN_HASH='{}'", outcome.token_hash)));
    assert!(env_raw.contains(&format!(
        "AIPA_COPILOT_BRIDGE_SECRET='{}'",
        outcome.bridge_secret
    )));
    assert!(env_raw.contains("AIPA_JIRA_BASE_URL=''"));
    assert!(env_raw.contains("AIPA_JIRA_API_TOKEN=''"));

    // Verify pairing URI format
    assert!(outcome.pairing_uri.starts_with("aipa://pair?"));
    assert!(outcome.pairing_uri.contains("url="));
    assert!(
        outcome
            .pairing_uri
            .contains(&format!("token={}", outcome.raw_token))
    );
    assert!(outcome.pairing_uri.contains("profile=enterprise_safe"));
    assert!(outcome.pairing_uri.contains("agent=copilot"));
    assert!(outcome.pairing_uri.contains("tracker=jira"));
}

#[test]
fn configured_profile_state_keeps_identical_session_ids_separate() {
    let root = TempDir::new().unwrap();
    let work_dir = root.path().join("work");
    let personal_dir = root.path().join("personal");
    fs::create_dir(&work_dir).unwrap();
    fs::create_dir(&personal_dir).unwrap();
    #[cfg(unix)]
    for dir in [&work_dir, &personal_dir] {
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).unwrap();
    }
    let config_for = |dir: &std::path::Path| BrokerConfig {
        state_dir: Some(dir.to_path_buf()),
        audit_log_path: dir.join("audit.jsonl"),
        allowed_workspaces: vec![root.path().to_path_buf()],
        ..BrokerConfig::default()
    };
    let work = config_for(&work_dir);
    let personal = config_for(&personal_dir);
    work.validate_agents().unwrap();
    personal.validate_agents().unwrap();

    save_conversation_model(&work.models_file_path(), "same", "work-model").unwrap();
    save_conversation_model(&personal.models_file_path(), "same", "personal-model").unwrap();
    save_session_annotation(
        &work.annotations_file_path(),
        "same",
        Some("work"),
        None,
        None,
    )
    .unwrap();
    save_session_annotation(
        &personal.annotations_file_path(),
        "same",
        Some("personal"),
        None,
        None,
    )
    .unwrap();
    let attachment =
        save_session_attachment(&work.attachments_dir(), "same", "note.txt", b"work").unwrap();
    save_session_attachment(&personal.attachments_dir(), "same", "note.txt", b"personal").unwrap();

    assert_eq!(
        load_conversation_models(&work.models_file_path())["same"],
        "work-model"
    );
    assert_eq!(
        load_conversation_models(&personal.models_file_path())["same"],
        "personal-model"
    );
    assert_eq!(
        load_session_annotations(&work.annotations_file_path())["same"]
            .title
            .as_deref(),
        Some("work")
    );
    assert_eq!(
        load_session_annotations(&personal.annotations_file_path())["same"]
            .title
            .as_deref(),
        Some("personal")
    );
    assert!(
        read_session_attachment(&personal.attachments_dir(), "same", &attachment.filename).is_err()
    );
    assert_eq!(
        fs::read(
            read_session_attachment(&work.attachments_dir(), "same", &attachment.filename).unwrap()
        )
        .unwrap(),
        b"work"
    );

    let mut invalid = personal;
    invalid.audit_log_path = work_dir.join("audit.jsonl");
    assert!(invalid.validate_agents().is_err());
    #[cfg(unix)]
    {
        invalid.audit_log_path = personal_dir.join("audit.jsonl");
        fs::set_permissions(&personal_dir, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(invalid.validate_agents().is_err());
    }
}

#[cfg(unix)]
#[test]
fn profile_runner_uses_only_the_selected_bundle_environment() {
    let root = TempDir::new().expect("temporary profiles");
    let binary = root.path().join("broker");
    fs::write(
        &binary,
        "#!/bin/sh\nprintf '%s\\n%s\\n%s\\n' \"$AIPA_CONFIG\" \"$AIPA_TEST_PROFILE\" \"${AIPA_JIRA_API_TOKEN-unset}\"\n",
    )
    .expect("write test broker");
    fs::set_permissions(&binary, fs::Permissions::from_mode(0o700)).expect("make executable");
    let runner = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../scripts/broker_runner.sh");

    for name in ["first", "second"] {
        let profile = root.path().join(name);
        fs::create_dir(&profile).expect("create profile");
        fs::write(profile.join("aipa.toml"), "").expect("write config");
        fs::write(
            profile.join(".env"),
            format!("AIPA_TEST_PROFILE='{name}'\n"),
        )
        .expect("write environment");
        let output = Command::new("/bin/bash")
            .arg(&runner)
            .arg("--profile-dir")
            .arg(&profile)
            .env("HOME", root.path())
            .env("AIPA_BROKER_BIN", &binary)
            .env("AIPA_JIRA_API_TOKEN", "ambient-credential")
            .env("AIPA_TEST_PROFILE", "wrong-profile")
            .output()
            .expect("run profile");
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        assert_eq!(
            String::from_utf8(output.stdout).expect("runner output"),
            format!("{}\n{name}\nunset\n", profile.join("aipa.toml").display())
        );
    }

    let invalid = Command::new("/bin/bash")
        .arg(&runner)
        .args(["--profile-dir", "relative-profile"])
        .env("HOME", root.path())
        .output()
        .expect("run invalid profile");
    assert!(!invalid.status.success());
    assert!(String::from_utf8_lossy(&invalid.stderr).contains("Usage:"));
}

#[test]
fn interactive_multi_agent_setup_prompts_for_each_workspace() {
    let output = TempDir::new().unwrap();
    let work = TempDir::new().unwrap();
    let personal = TempDir::new().unwrap();
    let mut child = Command::new(env!("CARGO_BIN_EXE_aipa-broker"))
        .args([
            "setup",
            "--profile",
            "enterprise_safe",
            "--agent",
            "copilot,antigravity",
            "--tracker",
            "none",
            "--network-mode",
            "loopback",
            "--bind-addr",
            "127.0.0.1:8765",
            "--output-dir",
        ])
        .arg(output.path())
        .arg("--workspace")
        .arg(work.path())
        .arg("--workspace")
        .arg(personal.path())
        .env("HOME", output.path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    writeln!(
        child.stdin.take().unwrap(),
        "{}\n{}\n\n",
        work.path().display(),
        personal.path().display()
    )
    .unwrap();
    let result = child.wait_with_output().unwrap();
    assert!(result.status.success());
    let stdout = String::from_utf8(result.stdout).unwrap();
    assert!(stdout.contains("Allowed workspaces for copilot"));
    assert!(stdout.contains("Allowed workspaces for antigravity"));
    let config = BrokerConfig::from_toml_file(&output.path().join("aipa.toml")).unwrap();
    assert!(config.validate_agents().is_ok());
    assert_eq!(
        config.agent_workspace_allowlist("copilot").unwrap(),
        &[work.path().canonicalize().unwrap()]
    );
    assert_eq!(
        config.agent_workspace_allowlist("antigravity").unwrap(),
        &[personal.path().canonicalize().unwrap()]
    );
}

#[test]
fn write_setup_bundle_personal_antigravity_notion_succeeds() {
    let output = TempDir::new().expect("create output tempdir");
    let workspace = TempDir::new().expect("create workspace tempdir");

    let answers = SetupAnswers {
        profile: SecurityProfile::Personal,
        agent_provider: "antigravity".to_string(),
        tracker_provider: "notion".to_string(),
        workspaces: vec![workspace.path().to_path_buf()],
        bind_addr: "127.0.0.1:8765".to_string(),
        network_mode: "tailscale".to_string(),
        public_host: Some("home-mac.tail123.ts.net".to_string()),
        ntfy_topic: None,
        whisper_model_path: None,
        agent_workspaces: Default::default(),
    };

    let outcome = write_setup_bundle(output.path(), &answers).expect("write personal setup bundle");
    let parsed =
        BrokerConfig::from_toml_file(&outcome.config_path).expect("parse generated aipa.toml");

    assert_eq!(parsed.profile, SecurityProfile::Personal);
    assert_eq!(parsed.agent_provider, "antigravity");
    assert_eq!(parsed.tracker_provider, "notion");
    assert!(verify_token_digest(&outcome.raw_token, &parsed.token_hash));

    #[cfg(unix)]
    {
        let mode = fs::metadata(&outcome.env_path)
            .expect("env metadata")
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(mode, 0o600);
    }

    let env_raw = fs::read_to_string(&outcome.env_path).expect("read .env");
    assert!(env_raw.contains("AIPA_SECURITY_PROFILE='personal'"));
    assert!(env_raw.contains("AIPA_AGENT_PROVIDER='antigravity'"));
    assert!(env_raw.contains("AIPA_TRACKER_PROVIDER='notion'"));
    assert!(env_raw.contains("AIPA_NOTION_API_TOKEN=''"));

    assert!(outcome.pairing_uri.starts_with("aipa://pair?"));
    assert_eq!(outcome.broker_url, "https://home-mac.tail123.ts.net");
    assert!(
        outcome
            .pairing_uri
            .contains("url=https%3A%2F%2Fhome-mac.tail123.ts.net&")
    );
    assert!(outcome.pairing_uri.contains("profile=personal"));
    assert!(outcome.pairing_uri.contains("agent=antigravity"));
    assert!(outcome.pairing_uri.contains("tracker=notion"));
    assert!(
        outcome
            .pairing_uri
            .contains(&format!("token={}", outcome.raw_token))
    );
}

#[test]
fn write_setup_bundle_rejects_empty_and_nonexistent_workspaces() {
    let output = TempDir::new().expect("create output tempdir");

    let empty_ws = SetupAnswers {
        profile: SecurityProfile::EnterpriseSafe,
        agent_provider: "copilot".to_string(),
        tracker_provider: "none".to_string(),
        workspaces: Vec::new(),
        bind_addr: "127.0.0.1:8765".to_string(),
        network_mode: "loopback".to_string(),
        public_host: None,
        ntfy_topic: None,
        whisper_model_path: None,
        agent_workspaces: Default::default(),
    };
    assert!(write_setup_bundle(output.path(), &empty_ws).is_err());

    let missing_ws = SetupAnswers {
        profile: SecurityProfile::EnterpriseSafe,
        agent_provider: "copilot".to_string(),
        tracker_provider: "none".to_string(),
        workspaces: vec![PathBuf::from("/nonexistent/aipa/workspace/path")],
        bind_addr: "127.0.0.1:8765".to_string(),
        network_mode: "loopback".to_string(),
        public_host: None,
        ntfy_topic: None,
        whisper_model_path: None,
        agent_workspaces: Default::default(),
    };
    assert!(write_setup_bundle(output.path(), &missing_ws).is_err());

    let file_path = output.path().join("not-a-dir.txt");
    fs::write(&file_path, "hello").expect("write regular file");
    let file_ws = SetupAnswers {
        profile: SecurityProfile::EnterpriseSafe,
        agent_provider: "copilot".to_string(),
        tracker_provider: "none".to_string(),
        workspaces: vec![file_path],
        bind_addr: "127.0.0.1:8765".to_string(),
        network_mode: "loopback".to_string(),
        public_host: None,
        ntfy_topic: None,
        whisper_model_path: None,
        agent_workspaces: Default::default(),
    };
    assert!(write_setup_bundle(output.path(), &file_ws).is_err());
}

#[test]
fn write_setup_bundle_allows_notion_under_enterprise_safe() {
    let output = TempDir::new().expect("create output tempdir");
    let workspace = TempDir::new().expect("create workspace tempdir");

    let answers = SetupAnswers {
        profile: SecurityProfile::EnterpriseSafe,
        agent_provider: "copilot".to_string(),
        tracker_provider: "notion".to_string(),
        workspaces: vec![workspace.path().to_path_buf()],
        bind_addr: "127.0.0.1:8765".to_string(),
        network_mode: "loopback".to_string(),
        public_host: None,
        ntfy_topic: None,
        whisper_model_path: None,
        agent_workspaces: Default::default(),
    };

    let outcome = write_setup_bundle(output.path(), &answers)
        .expect("notion should be allowed as an opt-in tracker under enterprise_safe");
    assert!(outcome.pairing_uri.contains("tracker=notion"));
}

#[test]
fn write_setup_bundle_lan_tls_generates_cert_and_0600_key_when_openssl_present() {
    let report = detect_environment();
    if !report.openssl.available {
        return;
    }

    let output = TempDir::new().expect("create output tempdir");
    let workspace = TempDir::new().expect("create workspace tempdir");

    let answers = SetupAnswers {
        profile: SecurityProfile::EnterpriseSafe,
        agent_provider: "copilot".to_string(),
        tracker_provider: "local_markdown".to_string(),
        workspaces: vec![workspace.path().to_path_buf()],
        bind_addr: "0.0.0.0:8765".to_string(),
        network_mode: "lan_tls".to_string(),
        public_host: Some("192.168.1.44".to_string()),
        ntfy_topic: None,
        whisper_model_path: None,
        agent_workspaces: Default::default(),
    };

    let outcome = write_setup_bundle(output.path(), &answers).expect("write lan_tls bundle");
    let cert_path = outcome.tls_cert_path.expect("tls cert path");
    let key_path = outcome.tls_key_path.expect("tls key path");
    assert!(cert_path.exists());
    assert!(key_path.exists());
    assert_eq!(outcome.broker_url, "https://192.168.1.44:8765");
    assert!(!outcome.pairing_uri.contains("localhost"));

    let san_out = std::process::Command::new("openssl")
        .args(["x509", "-in"])
        .arg(&cert_path)
        .args(["-noout", "-ext", "subjectAltName"])
        .output()
        .expect("inspect cert SAN");
    assert!(san_out.status.success());
    let san_text = String::from_utf8_lossy(&san_out.stdout);
    assert!(
        san_text.contains("IP Address:192.168.1.44"),
        "SAN: {san_text}"
    );
    assert!(san_text.contains("DNS:localhost"), "SAN: {san_text}");
    assert!(san_text.contains("IP Address:127.0.0.1"), "SAN: {san_text}");

    let parsed = BrokerConfig::from_toml_file(&outcome.config_path).expect("parse aipa.toml");
    assert_eq!(parsed.tls_cert_path, Some(cert_path.clone()));
    assert_eq!(parsed.tls_key_path, Some(key_path.clone()));
    assert!(parsed.validate_transport_security().is_ok());

    #[cfg(unix)]
    {
        let key_mode = fs::metadata(&key_path)
            .expect("key metadata")
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(key_mode, 0o600);
    }
}

#[test]
fn detect_environment_checks_expected_binaries() {
    let report = detect_environment();
    assert_eq!(report.code.name, "code");
    assert_eq!(report.gh.name, "gh");
    assert_eq!(report.whisper_cli.name, "whisper-cli");
    assert_eq!(report.ffmpeg.name, "ffmpeg");
    assert_eq!(report.tailscale.name, "tailscale");
    assert_eq!(report.openssl.name, "openssl");
}

#[tokio::test]
async fn onboarding_pair_endpoint_enforces_token_and_records_audit() {
    let output = TempDir::new().expect("create output tempdir");
    let workspace = TempDir::new().expect("create workspace tempdir");

    let answers = SetupAnswers {
        profile: SecurityProfile::EnterpriseSafe,
        agent_provider: "github-copilot".to_string(),
        tracker_provider: "jira".to_string(),
        workspaces: vec![workspace.path().to_path_buf()],
        bind_addr: "127.0.0.1:0".to_string(),
        network_mode: "loopback".to_string(),
        public_host: None,
        ntfy_topic: None,
        whisper_model_path: None,
        agent_workspaces: Default::default(),
    };

    let outcome = write_setup_bundle(output.path(), &answers).expect("write setup bundle");
    let mut config =
        BrokerConfig::from_toml_file(&outcome.config_path).expect("load generated config");
    config.audit_log_path = output.path().join("audit.jsonl");

    let state = Arc::new(AppState::new(config.clone()));
    let app = build_router(state);

    // Without token -> 401
    let unauth = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/onboarding/pair")
                .body(Body::empty())
                .expect("build unauth request"),
        )
        .await
        .expect("unauth response");
    assert_eq!(unauth.status(), StatusCode::UNAUTHORIZED);

    // With valid token -> 200 and audit entry
    let ok_res = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/onboarding/pair")
                .header("X-Aipa-Token", &outcome.raw_token)
                .header("X-Device-Id", "ios-test-device")
                .header("Content-Type", "application/json")
                .body(Body::from(r#"{"device_name":"Companion Phone"}"#))
                .expect("build valid pair request"),
        )
        .await
        .expect("valid pair response");
    assert_eq!(ok_res.status(), StatusCode::OK);

    let body = ok_res
        .into_body()
        .collect()
        .await
        .expect("collect pair response body")
        .to_bytes();
    let json: Value = serde_json::from_slice(&body).expect("parse pair json");
    assert_eq!(json["paired"], true);
    assert_eq!(json["device_id"], "ios-test-device");
    assert_eq!(json["profile"], "enterprise_safe");
    assert_eq!(json["agent_provider"], "copilot");
    assert_eq!(json["tracker_provider"], "jira");
    assert_eq!(json["features"]["enterprise_safe"], true);
    assert_eq!(json["features"]["trackers"], true);

    let audit_raw = fs::read_to_string(&config.audit_log_path).expect("read audit log");
    assert!(audit_raw.contains("ios-test-device"));
    assert!(audit_raw.contains("onboarding_pair"));
    assert!(audit_raw.contains("paired"));
}

#[test]
fn setup_cli_check_and_non_interactive_work_cleanly() {
    run_setup_cli(&["--check".to_string()]).expect("cli --check should succeed");

    let output = TempDir::new().expect("create output tempdir");
    let workspace = TempDir::new().expect("create workspace tempdir");

    run_setup_cli(&[
        "--non-interactive".to_string(),
        "--output-dir".to_string(),
        output.path().display().to_string(),
        "--profile".to_string(),
        "enterprise_safe".to_string(),
        "--agent".to_string(),
        "github-copilot".to_string(),
        "--tracker".to_string(),
        "local_markdown".to_string(),
        "--workspace".to_string(),
        workspace.path().display().to_string(),
        "--bind-addr".to_string(),
        "127.0.0.1:8765".to_string(),
        "--network-mode".to_string(),
        "loopback".to_string(),
    ])
    .expect("cli non-interactive setup should succeed");

    assert!(output.path().join("aipa.toml").exists());
    assert!(output.path().join(".env").exists());
}

#[test]
fn setup_cli_allows_a_distinct_copilot_bridge_port() {
    let output = TempDir::new().unwrap();
    let workspace = TempDir::new().unwrap();
    run_setup_cli(&[
        "--non-interactive".into(),
        "--output-dir".into(),
        output.path().display().to_string(),
        "--workspace".into(),
        workspace.path().display().to_string(),
        "--bind-addr".into(),
        "127.0.0.1:18765".into(),
        "--copilot-bridge-port".into(),
        "18766".into(),
    ])
    .expect("custom bridge port should be accepted");

    let config = fs::read_to_string(output.path().join("aipa.toml")).unwrap();
    let env = fs::read_to_string(output.path().join(".env")).unwrap();
    assert!(config.contains("http://127.0.0.1:18766"));
    assert!(env.contains("AIPA_COPILOT_BRIDGE_URL='http://127.0.0.1:18766'"));
}

#[test]
fn setup_cli_rejects_invalid_or_colliding_bridge_ports_before_writing() {
    let workspace = TempDir::new().unwrap();
    for (bind_addr, port) in [
        ("127.0.0.1:18765", "0"),
        ("127.0.0.1:18765", "65536"),
        ("127.0.0.1:18765", "18765"),
    ] {
        let output = TempDir::new().unwrap();
        let result = run_setup_cli(&[
            "--non-interactive".into(),
            "--output-dir".into(),
            output.path().display().to_string(),
            "--workspace".into(),
            workspace.path().display().to_string(),
            "--bind-addr".into(),
            bind_addr.into(),
            "--copilot-bridge-port".into(),
            port.into(),
        ]);
        assert!(result.is_err());
        assert!(!output.path().join("aipa.toml").exists());
        assert!(!output.path().join(".env").exists());
    }
    let output = TempDir::new().unwrap();
    assert!(
        run_setup_cli(&[
            "--non-interactive".into(),
            "--output-dir".into(),
            output.path().display().to_string(),
            "--workspace".into(),
            workspace.path().display().to_string(),
            "--bind-addr".into(),
            "127.0.0.1:8766".into(),
        ])
        .is_err()
    );
    assert!(!output.path().join("aipa.toml").exists());
}

#[test]
fn setup_refuses_to_reuse_existing_profile_state() {
    let output = TempDir::new().unwrap();
    let workspace = TempDir::new().unwrap();
    let args = [
        "--non-interactive".to_string(),
        "--output-dir".to_string(),
        output.path().display().to_string(),
        "--workspace".to_string(),
        workspace.path().display().to_string(),
    ];
    run_setup_cli(&args).unwrap();
    let config_path = output.path().join("aipa.toml");
    let env_path = output.path().join(".env");
    let config_before = fs::read(&config_path).unwrap();
    let env_before = fs::read(&env_path).unwrap();
    let marker = output.path().join(".aipa-state").join("existing-data");
    fs::write(&marker, "retained").unwrap();

    let mut new_profile_args = args.to_vec();
    new_profile_args.extend(["--profile".to_string(), "personal".to_string()]);
    assert!(run_setup_cli(&new_profile_args).is_err());
    assert_eq!(fs::read(&config_path).unwrap(), config_before);
    assert_eq!(fs::read(&env_path).unwrap(), env_before);
    assert_eq!(fs::read_to_string(&marker).unwrap(), "retained");

    fs::remove_file(config_path).unwrap();
    fs::remove_file(&env_path).unwrap();
    assert!(run_setup_cli(&new_profile_args).is_err());
    assert!(!env_path.exists());
    assert_eq!(fs::read_to_string(marker).unwrap(), "retained");
}

#[test]
fn write_setup_bundle_rejects_malformed_bind_addr_with_whitespace_or_delimiters() {
    let output = TempDir::new().expect("create output tempdir");
    let workspace = TempDir::new().expect("create workspace tempdir");

    for bad_addr in [
        "127.0.0.1:8765\nAIPA_EVIL=1",
        "127.0.0.1:8765\r",
        "bad host:8765",
        "example.com/path:8765",
        "example.com?q=1:8765",
        "example.com#frag:8765",
        "user@example.com:8765",
        "127.0.0.1:notaport",
        ":8765",
    ] {
        let answers = SetupAnswers {
            profile: SecurityProfile::EnterpriseSafe,
            agent_provider: "copilot".to_string(),
            tracker_provider: "none".to_string(),
            workspaces: vec![workspace.path().to_path_buf()],
            bind_addr: bad_addr.to_string(),
            network_mode: "loopback".to_string(),
            public_host: None,
            ntfy_topic: None,
            whisper_model_path: None,
            agent_workspaces: Default::default(),
        };
        assert!(
            write_setup_bundle(output.path(), &answers).is_err(),
            "expected bind_addr {bad_addr:?} to be rejected"
        );
    }
}

#[cfg(unix)]
#[test]
fn write_setup_bundle_preserves_preexisting_env() {
    use std::os::unix::fs::MetadataExt;

    let output = TempDir::new().expect("create output tempdir");
    let workspace = TempDir::new().expect("create workspace tempdir");
    let env_path = output.path().join(".env");

    fs::write(&env_path, "OLD=value\n").expect("create stale .env");
    fs::set_permissions(&env_path, fs::Permissions::from_mode(0o644))
        .expect("set 0644 on stale .env");
    let old_ino = fs::metadata(&env_path).expect("old metadata").ino();

    let answers = SetupAnswers {
        profile: SecurityProfile::EnterpriseSafe,
        agent_provider: "copilot".to_string(),
        tracker_provider: "none".to_string(),
        workspaces: vec![workspace.path().to_path_buf()],
        bind_addr: "127.0.0.1:8765".to_string(),
        network_mode: "loopback".to_string(),
        public_host: None,
        ntfy_topic: None,
        whisper_model_path: None,
        agent_workspaces: Default::default(),
    };

    assert!(write_setup_bundle(output.path(), &answers).is_err());
    let meta = fs::metadata(&env_path).expect("existing metadata");
    assert_eq!(meta.ino(), old_ino);
    assert_eq!(fs::read_to_string(env_path).unwrap(), "OLD=value\n");
    assert!(!output.path().join("aipa.toml").exists());
}

#[cfg(unix)]
#[test]
fn write_setup_bundle_quotes_workspace_paths_with_spaces_for_shell_source() {
    use std::process::Command;

    let output = TempDir::new().expect("create output tempdir");
    let ws_root = TempDir::new().expect("create workspace root");
    let spaced_ws = ws_root.path().join("my workspace's repo");
    fs::create_dir_all(&spaced_ws).expect("create workspace dir with space and apostrophe");
    let canonical_ws = fs::canonicalize(&spaced_ws).expect("canonicalize spaced workspace");

    let answers = SetupAnswers {
        profile: SecurityProfile::EnterpriseSafe,
        agent_provider: "copilot".to_string(),
        tracker_provider: "none".to_string(),
        workspaces: vec![spaced_ws],
        bind_addr: "127.0.0.1:8765".to_string(),
        network_mode: "loopback".to_string(),
        public_host: None,
        ntfy_topic: None,
        whisper_model_path: None,
        agent_workspaces: Default::default(),
    };

    let outcome = write_setup_bundle(output.path(), &answers).expect("write setup bundle");
    let sourced = Command::new("sh")
        .args([
            "-c",
            "set -e; . \"$1\"; printf '%s' \"$AIPA_ALLOWED_WORKSPACES\"",
            "sh",
        ])
        .arg(&outcome.env_path)
        .output()
        .expect("source generated .env via sh");
    assert!(
        sourced.status.success(),
        "sourcing .env failed: {}",
        String::from_utf8_lossy(&sourced.stderr)
    );
    assert_eq!(
        String::from_utf8_lossy(&sourced.stdout),
        canonical_ws.display().to_string()
    );
}

#[test]
fn write_setup_bundle_remote_0_0_0_0_never_emits_localhost_pairing_url() {
    let report = detect_environment();
    if !report.openssl.available {
        return;
    }

    let output = TempDir::new().expect("create output tempdir");
    let workspace = TempDir::new().expect("create workspace tempdir");

    let answers = SetupAnswers {
        profile: SecurityProfile::EnterpriseSafe,
        agent_provider: "copilot".to_string(),
        tracker_provider: "none".to_string(),
        workspaces: vec![workspace.path().to_path_buf()],
        bind_addr: "0.0.0.0:8765".to_string(),
        network_mode: "lan_tls".to_string(),
        public_host: None,
        ntfy_topic: None,
        whisper_model_path: None,
        agent_workspaces: Default::default(),
    };

    let outcome = write_setup_bundle(output.path(), &answers).expect("write lan_tls bundle");
    assert!(outcome.broker_url.starts_with("https://"));
    assert!(
        !outcome.broker_url.starts_with("https://localhost:"),
        "remote broker_url must not use localhost: {}",
        outcome.broker_url
    );
    assert!(
        !outcome.pairing_uri.contains("https%3A%2F%2Flocalhost"),
        "remote pairing_uri must not emit localhost: {}",
        outcome.pairing_uri
    );
}

#[test]
fn setup_wizard_writes_ntfy_env_only_when_topic_provided() {
    let output_with_topic = TempDir::new().expect("create output tempdir");
    let workspace = TempDir::new().expect("create workspace tempdir");

    run_setup_cli(&[
        "--non-interactive".to_string(),
        "--output-dir".to_string(),
        output_with_topic.path().display().to_string(),
        "--workspace".to_string(),
        workspace.path().display().to_string(),
        "--ntfy-topic".to_string(),
        "demo-topic-alerts".to_string(),
    ])
    .expect("cli setup with --ntfy-topic should succeed");

    let env_with_topic =
        fs::read_to_string(output_with_topic.path().join(".env")).expect("read .env");
    assert!(env_with_topic.contains("AIPA_NTFY_BASE_URL='https://ntfy.sh'"));
    assert!(env_with_topic.contains("AIPA_NTFY_TOPIC='demo-topic-alerts'"));

    let toml_with_topic =
        fs::read_to_string(output_with_topic.path().join("aipa.toml")).expect("read aipa.toml");
    assert!(!toml_with_topic.contains("demo-topic-alerts"));

    let output_without_topic = TempDir::new().expect("create output tempdir without topic");
    run_setup_cli(&[
        "--non-interactive".to_string(),
        "--output-dir".to_string(),
        output_without_topic.path().display().to_string(),
        "--workspace".to_string(),
        workspace.path().display().to_string(),
    ])
    .expect("cli setup without --ntfy-topic should succeed");

    let env_without_topic =
        fs::read_to_string(output_without_topic.path().join(".env")).expect("read .env");
    assert!(!env_without_topic.contains("AIPA_NTFY_TOPIC"));
    assert!(!env_without_topic.contains("AIPA_NTFY_BASE_URL"));

    let bad_answers = SetupAnswers {
        profile: SecurityProfile::EnterpriseSafe,
        agent_provider: "copilot".to_string(),
        tracker_provider: "none".to_string(),
        workspaces: vec![workspace.path().to_path_buf()],
        bind_addr: "127.0.0.1:8765".to_string(),
        network_mode: "loopback".to_string(),
        public_host: None,
        ntfy_topic: Some("bad topic/with space".to_string()),
        whisper_model_path: None,
        agent_workspaces: Default::default(),
    };
    assert!(write_setup_bundle(output_without_topic.path(), &bad_answers).is_err());
}

#[test]
fn setup_wizard_writes_whisper_model_and_detects_home_ggml_small() {
    let fake_home = TempDir::new().expect("create fake home");
    assert_eq!(detect_whisper_model_in_home(fake_home.path()), None);

    let models_dir = fake_home.path().join(".aipa").join("models");
    fs::create_dir_all(&models_dir).expect("create models dir");
    let detected_model = models_dir.join("ggml-small.bin");
    fs::write(&detected_model, b"dummy-ggml").expect("write dummy ggml-small.bin");
    assert_eq!(
        detect_whisper_model_in_home(fake_home.path()),
        Some(detected_model.clone())
    );

    let output_with_model = TempDir::new().expect("create output tempdir");
    let workspace = TempDir::new().expect("create workspace tempdir");

    run_setup_cli(&[
        "--non-interactive".to_string(),
        "--output-dir".to_string(),
        output_with_model.path().display().to_string(),
        "--workspace".to_string(),
        workspace.path().display().to_string(),
        "--whisper-model".to_string(),
        detected_model.display().to_string(),
    ])
    .expect("cli setup with --whisper-model should succeed");

    let parsed = BrokerConfig::from_toml_file(&output_with_model.path().join("aipa.toml"))
        .expect("parse aipa.toml");
    assert_eq!(parsed.whisper_model, detected_model);

    let env_raw = fs::read_to_string(output_with_model.path().join(".env")).expect("read .env");
    assert!(env_raw.contains(&format!(
        "AIPA_WHISPER_MODEL='{}'",
        detected_model.display()
    )));

    let output_default = TempDir::new().expect("create output tempdir without whisper model");
    let answers_none = SetupAnswers {
        profile: SecurityProfile::EnterpriseSafe,
        agent_provider: "copilot".to_string(),
        tracker_provider: "none".to_string(),
        workspaces: vec![workspace.path().to_path_buf()],
        bind_addr: "127.0.0.1:8765".to_string(),
        network_mode: "loopback".to_string(),
        public_host: None,
        ntfy_topic: None,
        whisper_model_path: None,
        agent_workspaces: Default::default(),
    };
    let outcome_none =
        write_setup_bundle(output_default.path(), &answers_none).expect("write default bundle");
    let parsed_none =
        BrokerConfig::from_toml_file(&outcome_none.config_path).expect("parse default aipa.toml");
    assert_eq!(
        parsed_none.whisper_model,
        PathBuf::from("models/ggml-base.bin")
    );
    let env_none = fs::read_to_string(&outcome_none.env_path).expect("read default .env");
    assert!(!env_none.contains("AIPA_WHISPER_MODEL"));
}

#[test]
fn setup_wizard_tailscale_magicdns_uses_https_and_loopback_enterprise_safe() {
    let output = TempDir::new().expect("create output tempdir");
    let workspace = TempDir::new().expect("create workspace tempdir");

    run_setup_cli(&[
        "--non-interactive".to_string(),
        "--output-dir".to_string(),
        output.path().display().to_string(),
        "--profile".to_string(),
        "enterprise_safe".to_string(),
        "--agent".to_string(),
        "copilot".to_string(),
        "--workspace".to_string(),
        workspace.path().display().to_string(),
        "--network-mode".to_string(),
        "tailscale".to_string(),
        "--public-host".to_string(),
        "corp-laptop.tail999.ts.net.".to_string(),
        "--ntfy-auto".to_string(),
    ])
    .expect("tailscale setup with --ntfy-auto should succeed");

    let config = BrokerConfig::from_toml_file(&output.path().join("aipa.toml"))
        .expect("parse tailscale aipa.toml");
    assert_eq!(config.profile, SecurityProfile::EnterpriseSafe);
    assert_eq!(config.bind_addr, "127.0.0.1:8765");
    assert!(config.validate_transport_security().is_ok());

    let env_raw = fs::read_to_string(output.path().join(".env")).expect("read .env");
    assert!(env_raw.contains("AIPA_NTFY_BASE_URL='https://ntfy.sh'"));
    let topic_line = env_raw
        .lines()
        .find(|line| line.starts_with("AIPA_NTFY_TOPIC="))
        .expect("AIPA_NTFY_TOPIC written by --ntfy-auto");
    assert!(
        topic_line.contains("'aipa-"),
        "expected aipa- prefixed topic, got: {topic_line}"
    );

    let answers = SetupAnswers {
        profile: SecurityProfile::EnterpriseSafe,
        agent_provider: "copilot".to_string(),
        tracker_provider: "none".to_string(),
        workspaces: vec![workspace.path().to_path_buf()],
        bind_addr: "127.0.0.1:8765".to_string(),
        network_mode: "tailscale".to_string(),
        public_host: Some("corp-laptop.tail999.ts.net.".to_string()),
        ntfy_topic: None,
        whisper_model_path: None,
        agent_workspaces: Default::default(),
    };
    let second_output = TempDir::new().expect("create second output tempdir");
    let outcome =
        write_setup_bundle(second_output.path(), &answers).expect("write tailscale bundle");
    assert_eq!(outcome.broker_url, "https://corp-laptop.tail999.ts.net");
    assert!(
        outcome
            .pairing_uri
            .contains("url=https%3A%2F%2Fcorp-laptop.tail999.ts.net&"),
        "expected HTTPS MagicDNS URL in pairing URI: {}",
        outcome.pairing_uri
    );
}

#[test]
fn setup_wizard_tailscale_rejects_plain_http_url_before_writing_secrets() {
    let output = TempDir::new().expect("create output tempdir");
    let workspace = TempDir::new().expect("create workspace tempdir");

    for (bind_addr, public_host) in [
        ("100.64.0.7:8765", None),
        ("127.0.0.1:8765", Some("100.64.0.7".to_string())),
    ] {
        let answers = SetupAnswers {
            profile: SecurityProfile::EnterpriseSafe,
            agent_provider: "copilot".to_string(),
            tracker_provider: "none".to_string(),
            workspaces: vec![workspace.path().to_path_buf()],
            bind_addr: bind_addr.to_string(),
            network_mode: "tailscale".to_string(),
            public_host,
            ntfy_topic: None,
            whisper_model_path: None,
            agent_workspaces: Default::default(),
        };
        let err = write_setup_bundle(output.path(), &answers)
            .expect_err("plain HTTP tailscale URL must be rejected");
        assert!(
            err.to_string().contains("insecure broker URL 'http://"),
            "unexpected error: {err}"
        );
    }
    assert!(!output.path().join(".env").exists());
    assert!(!output.path().join("aipa.toml").exists());
}
