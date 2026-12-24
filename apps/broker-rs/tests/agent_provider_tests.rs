use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::extract::State as AxumState;
use axum::http::{HeaderMap, Request, StatusCode};
use axum::routing::{get, post};
use axum::{Json, Router};
use http_body_util::BodyExt;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tempfile::TempDir;
use tokio::net::TcpListener;
use tower::ServiceExt;

use aipa_broker::config::{BrokerConfig, SecurityProfile};
use aipa_broker::security::hash_token;
use aipa_broker::{AppState, build_router};

#[derive(Debug, Clone, Serialize, Deserialize)]
struct RecordedInteractionRespond {
    secret: Option<String>,
    session_id: String,
    interaction_id: String,
    approved: bool,
    deny_reason: Option<String>,
}

#[derive(Debug, Default)]
struct MockBridgeState {
    expected_secret: String,
    prompt_calls: Mutex<Vec<Value>>,
    respond_calls: Mutex<Vec<RecordedInteractionRespond>>,
    stop_calls: Mutex<Vec<String>>,
    waiting_sessions: Mutex<std::collections::HashSet<String>>,
    seeded_sessions: Mutex<Vec<Value>>,
    next_interaction_id: Mutex<usize>,
}

async fn mock_bridge_health(
    AxumState(state): AxumState<Arc<MockBridgeState>>,
    headers: HeaderMap,
) -> Result<Json<Value>, StatusCode> {
    check_bridge_secret(&headers, &state.expected_secret)?;
    Ok(Json(json!({ "ok": true, "model": "copilot-test" })))
}

async fn mock_bridge_sessions(
    AxumState(state): AxumState<Arc<MockBridgeState>>,
    headers: HeaderMap,
) -> Result<Json<Value>, StatusCode> {
    check_bridge_secret(&headers, &state.expected_secret)?;
    let sessions = state.seeded_sessions.lock().expect("lock").clone();
    Ok(Json(json!({ "sessions": sessions })))
}

async fn mock_bridge_prompt(
    AxumState(state): AxumState<Arc<MockBridgeState>>,
    headers: HeaderMap,
    Json(payload): Json<Value>,
) -> Result<Json<Value>, StatusCode> {
    check_bridge_secret(&headers, &state.expected_secret)?;
    let session_id = payload["session_id"]
        .as_str()
        .unwrap_or_default()
        .to_string();
    if state
        .waiting_sessions
        .lock()
        .expect("lock")
        .contains(&session_id)
    {
        return Err(StatusCode::BAD_REQUEST);
    }
    state.prompt_calls.lock().expect("lock").push(payload);
    state
        .waiting_sessions
        .lock()
        .expect("lock")
        .insert(session_id);

    let mut counter = state.next_interaction_id.lock().expect("lock");
    *counter += 1;
    let int_id = format!("int-{}", *counter);

    Ok(Json(json!({
        "status": "waiting",
        "reply": "Proposed command requires approval.",
        "pending_interactions": [
            {
                "id": int_id,
                "kind": "command",
                "title": "Run shell command",
                "command": "cargo test --workspace",
                "risk_level": "high"
            }
        ]
    })))
}

async fn mock_bridge_stop(
    AxumState(state): AxumState<Arc<MockBridgeState>>,
    headers: HeaderMap,
    Json(payload): Json<Value>,
) -> Result<Json<Value>, StatusCode> {
    check_bridge_secret(&headers, &state.expected_secret)?;
    let session_id = payload["session_id"]
        .as_str()
        .unwrap_or_default()
        .to_string();
    state
        .stop_calls
        .lock()
        .expect("lock")
        .push(session_id.clone());
    state
        .waiting_sessions
        .lock()
        .expect("lock")
        .remove(&session_id);
    Ok(Json(json!({ "ok": true, "status": "idle" })))
}

async fn mock_bridge_respond(
    AxumState(state): AxumState<Arc<MockBridgeState>>,
    headers: HeaderMap,
    Json(payload): Json<Value>,
) -> Result<Json<Value>, StatusCode> {
    check_bridge_secret(&headers, &state.expected_secret)?;
    let secret = headers
        .get("X-Bridge-Secret")
        .and_then(|v| v.to_str().ok())
        .map(ToString::to_string);

    let approved = payload["approved"].as_bool().unwrap_or(false);
    let recorded = RecordedInteractionRespond {
        secret,
        session_id: payload["session_id"]
            .as_str()
            .unwrap_or_default()
            .to_string(),
        interaction_id: payload["interaction_id"]
            .as_str()
            .unwrap_or_default()
            .to_string(),
        approved,
        deny_reason: payload["deny_reason"].as_str().map(ToString::to_string),
    };
    state.respond_calls.lock().expect("lock").push(recorded);
    state
        .waiting_sessions
        .lock()
        .expect("lock")
        .remove(payload["session_id"].as_str().unwrap_or_default());

    let reply = if approved {
        "Command approved and executed."
    } else {
        "Command rejected by user."
    };

    Ok(Json(json!({
        "ok": true,
        "status": "idle",
        "reply": reply
    })))
}

fn check_bridge_secret(headers: &HeaderMap, expected: &str) -> Result<(), StatusCode> {
    let provided = headers
        .get("X-Bridge-Secret")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    if provided == expected {
        Ok(())
    } else {
        Err(StatusCode::UNAUTHORIZED)
    }
}

async fn spawn_mock_bridge(secret: &str) -> (String, Arc<MockBridgeState>) {
    let state = Arc::new(MockBridgeState {
        expected_secret: secret.to_string(),
        ..Default::default()
    });
    let app = Router::new()
        .route("/bridge/health", get(mock_bridge_health))
        .route("/bridge/sessions", get(mock_bridge_sessions))
        .route("/bridge/sessions/stop", post(mock_bridge_stop))
        .route("/bridge/prompt", post(mock_bridge_prompt))
        .route("/bridge/interactions/respond", post(mock_bridge_respond))
        .with_state(state.clone());

    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind mock bridge");
    let addr = listener.local_addr().expect("mock bridge addr");
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    (format!("http://{addr}"), state)
}

async fn unused_loopback_url() -> String {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind ephemeral port");
    let addr = listener.local_addr().expect("ephemeral addr");
    drop(listener);
    format!("http://{addr}")
}

fn build_test_config(
    profile: SecurityProfile,
    workspace: PathBuf,
    token: &str,
    bridge_url: String,
    bridge_secret: &str,
    audit_path: PathBuf,
) -> BrokerConfig {
    BrokerConfig {
        profile,
        agent_provider: "copilot".to_string(),
        tracker_provider: "none".to_string(),
        allowed_workspaces: vec![workspace],
        bind_addr: "127.0.0.1:0".to_string(),
        token_hash: hash_token(token),
        copilot_bridge_url: bridge_url,
        copilot_bridge_secret: bridge_secret.to_string(),
        audit_log_path: audit_path,
        ..BrokerConfig::default()
    }
}

async fn json_body(res: axum::response::Response) -> Value {
    let bytes = res
        .into_body()
        .collect()
        .await
        .expect("collect response body")
        .to_bytes();
    serde_json::from_slice(&bytes).expect("parse json response")
}

#[tokio::test]
async fn separate_brokers_keep_tokens_workspaces_sessions_and_bridge_prompts_separate() {
    let root = TempDir::new().expect("temporary profiles");
    let mut profiles = Vec::new();
    for (name, token, secret) in [
        ("first", "first-token", "first-bridge-secret"),
        ("second", "second-token", "second-bridge-secret"),
    ] {
        let workspace = root.path().join(format!("{name}-workspace"));
        let state_dir = root.path().join(format!("{name}-state"));
        fs::create_dir(&workspace).expect("create workspace");
        fs::create_dir(&state_dir).expect("create state");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&state_dir, fs::Permissions::from_mode(0o700))
                .expect("restrict state permissions");
        }
        let (bridge_url, bridge) = spawn_mock_bridge(secret).await;
        let mut config = build_test_config(
            SecurityProfile::EnterpriseSafe,
            workspace.clone(),
            token,
            bridge_url,
            secret,
            state_dir.join("audit.jsonl"),
        );
        config.state_dir = Some(state_dir);
        config.validate_agents().expect("valid profile");
        let app = build_router(Arc::new(AppState::new(config)));
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind broker");
        let url = format!("http://{}", listener.local_addr().expect("broker address"));
        let server = tokio::spawn(async move {
            axum::serve(listener, app).await.expect("serve broker");
        });
        profiles.push((url, workspace, token, bridge, server));
    }

    let client = reqwest::Client::new();
    let (_, first_workspace, first_token, first_bridge, _) = &profiles[0];
    let (second_url, second_workspace, second_token, second_bridge, _) = &profiles[1];
    let cross_token = client
        .get(format!("{second_url}/v1/agents/sessions"))
        .header("X-Aipa-Token", *first_token)
        .send()
        .await
        .expect("cross-token request");
    assert_eq!(cross_token.status(), StatusCode::UNAUTHORIZED);

    let cross_workspace = client
        .post(format!("{second_url}/v1/agents/sessions"))
        .header("X-Aipa-Token", *second_token)
        .json(&json!({"workspace": first_workspace, "title": "wrong workspace"}))
        .send()
        .await
        .expect("cross-workspace request");
    assert_eq!(cross_workspace.status(), StatusCode::FORBIDDEN);

    let mut sessions = Vec::new();
    for (url, workspace, token, _, _) in &profiles {
        let response = client
            .post(format!("{url}/v1/agents/sessions"))
            .header("X-Aipa-Token", *token)
            .json(&json!({"workspace": workspace, "title": "profile session"}))
            .send()
            .await
            .expect("create session");
        assert_eq!(response.status(), StatusCode::CREATED);
        let session: Value = response.json().await.expect("created session");
        sessions.push(session["id"].as_str().expect("session id").to_string());
    }
    let cross_session = client
        .post(format!(
            "{second_url}/v1/agents/sessions/{}/messages",
            sessions[0]
        ))
        .header("X-Aipa-Token", *second_token)
        .json(&json!({"message": "must not reach either bridge"}))
        .send()
        .await
        .expect("cross-session request");
    assert_eq!(cross_session.status(), StatusCode::NOT_FOUND);

    for (index, (url, _, token, _, _)) in profiles.iter().enumerate() {
        let response = client
            .post(format!(
                "{url}/v1/agents/sessions/{}/messages",
                sessions[index]
            ))
            .header("X-Aipa-Token", *token)
            .json(&json!({"message": format!("prompt-{index}")}))
            .send()
            .await
            .expect("send profile prompt");
        assert_eq!(response.status(), StatusCode::OK);
    }
    let first_calls = first_bridge.prompt_calls.lock().expect("first calls");
    let second_calls = second_bridge.prompt_calls.lock().expect("second calls");
    assert_eq!(first_calls.len(), 1);
    assert_eq!(second_calls.len(), 1);
    assert_eq!(first_calls[0]["prompt"], "prompt-0");
    assert_eq!(second_calls[0]["prompt"], "prompt-1");
    assert_eq!(
        first_calls[0]["workspace"],
        json!(fs::canonicalize(first_workspace).expect("canonical first workspace"))
    );
    assert_eq!(
        second_calls[0]["workspace"],
        json!(fs::canonicalize(second_workspace).expect("canonical second workspace"))
    );
    drop(first_calls);
    drop(second_calls);
    for (_, _, _, _, server) in profiles {
        server.abort();
    }
}

#[tokio::test]
async fn create_session_outside_allowed_workspaces_returns_403() {
    let allowed = TempDir::new().expect("allowed dir");
    let outside = TempDir::new().expect("outside dir");
    let audit_path = allowed.path().join("audit.jsonl");
    let token = "test-token";
    let (bridge_url, _) = spawn_mock_bridge("bridge-sec").await;

    let cfg = build_test_config(
        SecurityProfile::EnterpriseSafe,
        allowed.path().to_path_buf(),
        token,
        bridge_url,
        "bridge-sec",
        audit_path.clone(),
    );
    let app = build_router(Arc::new(AppState::new(cfg)));

    let res = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/agents/sessions")
                .header("X-Aipa-Token", token)
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({
                        "workspace": outside.path(),
                        "title": "Escape attempt"
                    })
                    .to_string(),
                ))
                .expect("build request"),
        )
        .await
        .expect("response");

    assert_eq!(res.status(), StatusCode::FORBIDDEN);
    let audit_raw = fs::read_to_string(&audit_path).expect("audit log written");
    assert!(audit_raw.contains("denied"));
}

#[tokio::test]
async fn pending_approval_gate_pauses_in_waiting_and_requires_explicit_approval() {
    let allowed = TempDir::new().expect("allowed dir");
    let audit_path = allowed.path().join("audit.jsonl");
    let token = "test-token";
    let secret = "bridge-secret-123";
    let (bridge_url, bridge_state) = spawn_mock_bridge(secret).await;

    let mut cfg = build_test_config(
        SecurityProfile::EnterpriseSafe,
        allowed.path().to_path_buf(),
        token,
        bridge_url,
        secret,
        audit_path.clone(),
    );
    let one_time_pair_code = "aipa_pair_local_once_42";
    cfg.pairing_code_hash = Some(hash_token(one_time_pair_code));
    cfg.pairing_code_expires_at =
        Some((chrono::Utc::now() + chrono::Duration::minutes(10)).to_rfc3339());
    let app = build_router(Arc::new(AppState::new(cfg)));

    // Capabilities reports agent_connected: true
    let cap_res = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/v1/capabilities")
                .header("X-Aipa-Token", token)
                .body(Body::empty())
                .expect("capabilities req"),
        )
        .await
        .expect("capabilities res");
    assert_eq!(cap_res.status(), StatusCode::OK);
    let cap_json = json_body(cap_res).await;
    assert_eq!(cap_json["agent_connected"], true);

    // Create session in allowed workspace
    let create_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/agents/sessions")
                .header("X-Aipa-Token", token)
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({
                        "workspace": allowed.path(),
                        "title": "Session 1"
                    })
                    .to_string(),
                ))
                .expect("create req"),
        )
        .await
        .expect("create res");
    assert_eq!(create_res.status(), StatusCode::CREATED);
    let created = json_body(create_res).await;
    let session_id = created["id"].as_str().expect("session id").to_string();
    assert_eq!(created["status"], "idle");

    // List sessions includes created session
    let list_res = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/v1/agents/sessions")
                .header("X-Aipa-Token", token)
                .body(Body::empty())
                .expect("list req"),
        )
        .await
        .expect("list res");
    assert_eq!(list_res.status(), StatusCode::OK);
    let list_json = json_body(list_res).await;
    assert_eq!(list_json["sessions"].as_array().map(Vec::len), Some(1));

    // Send prompt -> transitions to waiting with pending interaction, no auto-approve
    let msg_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/v1/agents/sessions/{session_id}/messages"))
                .header("X-Aipa-Token", token)
                .header("Content-Type", "application/json")
                .body(Body::from(json!({ "message": "Run tests" }).to_string()))
                .expect("msg req"),
        )
        .await
        .expect("msg res");
    assert_eq!(msg_res.status(), StatusCode::OK);
    let msg_json = json_body(msg_res).await;
    assert_eq!(msg_json["status"], "waiting");
    let pending = msg_json["pending_interactions"]
        .as_array()
        .expect("pending array");
    assert_eq!(pending.len(), 1);
    assert_eq!(pending[0]["risk_level"], "high");
    let interaction_id = pending[0]["id"]
        .as_str()
        .expect("interaction id")
        .to_string();
    let approval_nonce = pending[0]["approval_nonce"]
        .as_str()
        .expect("approval nonce")
        .to_string();
    let approval_expires_at = pending[0]["approval_expires_at"]
        .as_str()
        .expect("approval expires_at")
        .to_string();
    let action_sha256 = pending[0]["action_sha256"]
        .as_str()
        .expect("action sha256")
        .to_string();
    assert!(bridge_state.respond_calls.lock().expect("lock").is_empty());

    // Attempting to send another message while waiting is blocked
    let blocked_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/v1/agents/sessions/{session_id}/messages"))
                .header("X-Aipa-Token", token)
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({ "message": "Skip approval" }).to_string(),
                ))
                .expect("blocked req"),
        )
        .await
        .expect("blocked res");
    assert_eq!(blocked_res.status(), StatusCode::BAD_REQUEST);

    // Bearer-token-only approval without cryptographic proof MUST be rejected with 403
    let unsigned_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!(
                    "/v1/agents/sessions/{session_id}/interactions/respond"
                ))
                .header("X-Aipa-Token", token)
                .header("X-Device-Id", "iphone-qa")
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({
                        "interaction_id": interaction_id,
                        "approved": true
                    })
                    .to_string(),
                ))
                .expect("unsigned req"),
        )
        .await
        .expect("unsigned res");
    assert_eq!(unsigned_res.status(), StatusCode::FORBIDDEN);
    assert!(bridge_state.respond_calls.lock().expect("lock").is_empty());

    // Pair device with an Ed25519 public key
    use base64::Engine as _;
    use ring::rand::SystemRandom;
    use ring::signature::{Ed25519KeyPair, KeyPair as _};

    let rng = SystemRandom::new();
    let pkcs8 = Ed25519KeyPair::generate_pkcs8(&rng).expect("generate ed25519");
    let keypair = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).expect("parse ed25519");
    let pubkey_b64 =
        base64::engine::general_purpose::STANDARD.encode(keypair.public_key().as_ref());

    // Pair device WITHOUT the one-time local pairing code MUST be rejected (403)
    let unauthorized_pair_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/onboarding/pair")
                .header("X-Aipa-Token", token)
                .header("X-Device-Id", "iphone-qa")
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({
                        "device_id": "iphone-qa",
                        "device_public_key": pubkey_b64
                    })
                    .to_string(),
                ))
                .expect("unauthorized pair req"),
        )
        .await
        .expect("unauthorized pair res");
    assert_eq!(unauthorized_pair_res.status(), StatusCode::FORBIDDEN);

    // Pair device WITH the valid one-time local pairing code succeeds and burns the code
    let pair_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/onboarding/pair")
                .header("X-Aipa-Token", token)
                .header("X-Device-Id", "iphone-qa")
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({
                        "device_id": "iphone-qa",
                        "device_public_key": pubkey_b64,
                        "pairing_code": one_time_pair_code
                    })
                    .to_string(),
                ))
                .expect("pair req"),
        )
        .await
        .expect("pair res");
    assert_eq!(pair_res.status(), StatusCode::OK);
    let pair_json = json_body(pair_res).await;
    assert_eq!(pair_json["device_key_registered"], true);

    // Attacker with bearer token CANNOT enroll a second device (pairing code already burned)
    let attacker_pkcs8 = Ed25519KeyPair::generate_pkcs8(&rng).expect("attacker ed25519");
    let attacker_kp = Ed25519KeyPair::from_pkcs8(attacker_pkcs8.as_ref()).expect("attacker kp");
    let attacker_pub =
        base64::engine::general_purpose::STANDARD.encode(attacker_kp.public_key().as_ref());
    let burned_pair_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/onboarding/pair")
                .header("X-Aipa-Token", token)
                .header("X-Device-Id", "attacker-device")
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({
                        "device_id": "attacker-device",
                        "device_public_key": attacker_pub,
                        "pairing_code": one_time_pair_code
                    })
                    .to_string(),
                ))
                .expect("burned pair req"),
        )
        .await
        .expect("burned pair res");
    assert_eq!(burned_pair_res.status(), StatusCode::FORBIDDEN);

    // Attacker with bearer token CANNOT overwrite an existing device's public key (409 Conflict)
    let overwrite_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/onboarding/pair")
                .header("X-Aipa-Token", token)
                .header("X-Device-Id", "iphone-qa")
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({
                        "device_id": "iphone-qa",
                        "device_public_key": attacker_pub
                    })
                    .to_string(),
                ))
                .expect("overwrite req"),
        )
        .await
        .expect("overwrite res");
    assert_eq!(overwrite_res.status(), StatusCode::CONFLICT);

    // Forged signature is rejected with 403
    let forged_sig_b64 = base64::engine::general_purpose::STANDARD.encode([0u8; 64]);
    let forged_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!(
                    "/v1/agents/sessions/{session_id}/interactions/respond"
                ))
                .header("X-Aipa-Token", token)
                .header("X-Device-Id", "iphone-qa")
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({
                        "interaction_id": interaction_id,
                        "approved": true,
                        "approval_proof": {
                            "device_id": "iphone-qa",
                            "nonce": approval_nonce,
                            "signature": forged_sig_b64
                        }
                    })
                    .to_string(),
                ))
                .expect("forged req"),
        )
        .await
        .expect("forged res");
    assert_eq!(forged_res.status(), StatusCode::FORBIDDEN);
    assert!(bridge_state.respond_calls.lock().expect("lock").is_empty());

    // Valid Ed25519 signature over canonical approval payload succeeds and consumes nonce
    let canonical_msg = aipa_broker::approval_auth::canonical_approval_message(
        &session_id,
        &interaction_id,
        &action_sha256,
        &approval_nonce,
        &approval_expires_at,
    );
    let sig_b64 = base64::engine::general_purpose::STANDARD
        .encode(keypair.sign(canonical_msg.as_bytes()).as_ref());

    let respond_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!(
                    "/v1/agents/sessions/{session_id}/interactions/respond"
                ))
                .header("X-Aipa-Token", token)
                .header("X-Device-Id", "spoofed-header")
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({
                        "interaction_id": interaction_id,
                        "approved": true,
                        "approval_proof": {
                            "device_id": "iphone-qa",
                            "nonce": approval_nonce,
                            "signature": sig_b64
                        }
                    })
                    .to_string(),
                ))
                .expect("respond req"),
        )
        .await
        .expect("respond res");
    assert_eq!(respond_res.status(), StatusCode::OK);

    // Replaying the same signed proof fails because the single-use nonce was consumed
    let replay_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!(
                    "/v1/agents/sessions/{session_id}/interactions/respond"
                ))
                .header("X-Aipa-Token", token)
                .header("X-Device-Id", "iphone-qa")
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({
                        "interaction_id": interaction_id,
                        "approved": true,
                        "approval_proof": {
                            "device_id": "iphone-qa",
                            "nonce": approval_nonce,
                            "signature": sig_b64
                        }
                    })
                    .to_string(),
                ))
                .expect("replay req"),
        )
        .await
        .expect("replay res");
    assert_eq!(replay_res.status(), StatusCode::FORBIDDEN);
    let respond_json = json_body(respond_res).await;
    assert_eq!(respond_json["ok"], true);
    assert_eq!(respond_json["status"], "idle");
    assert_eq!(
        respond_json["pending_interactions"]
            .as_array()
            .map(Vec::len),
        Some(0)
    );

    {
        let recorded = bridge_state.respond_calls.lock().expect("lock");
        assert_eq!(recorded.len(), 1);
        assert_eq!(recorded[0].secret.as_deref(), Some(secret));
        assert!(recorded[0].approved);
    }

    let audit_raw = fs::read_to_string(&audit_path).expect("read audit log");
    assert!(audit_raw.contains("iphone-qa"));
    assert!(audit_raw.contains("approved"));

    // Transcript contains messages
    let transcript_res = app
        .oneshot(
            Request::builder()
                .uri(format!("/v1/agents/sessions/{session_id}/transcript"))
                .header("X-Aipa-Token", token)
                .body(Body::empty())
                .expect("transcript req"),
        )
        .await
        .expect("transcript res");
    assert_eq!(transcript_res.status(), StatusCode::OK);
    let transcript_json = json_body(transcript_res).await;
    let msgs = transcript_json["messages"].as_array().expect("messages");
    assert!(msgs.len() >= 2);
}

#[tokio::test]
async fn rejecting_interaction_forwards_deny_reason_and_audits_rejection() {
    let allowed = TempDir::new().expect("allowed dir");
    let audit_path = allowed.path().join("audit.jsonl");
    let token = "test-token";
    let secret = "bridge-secret-xyz";
    let (bridge_url, bridge_state) = spawn_mock_bridge(secret).await;

    let mut cfg = build_test_config(
        SecurityProfile::EnterpriseSafe,
        allowed.path().to_path_buf(),
        token,
        bridge_url,
        secret,
        audit_path.clone(),
    );
    let one_time_pair_code = "aipa_pair_local_once_42";
    cfg.pairing_code_hash = Some(hash_token(one_time_pair_code));
    cfg.pairing_code_expires_at =
        Some((chrono::Utc::now() + chrono::Duration::minutes(10)).to_rfc3339());
    let app = build_router(Arc::new(AppState::new(cfg)));

    let create_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/agents/sessions")
                .header("X-Aipa-Token", token)
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({
                        "workspace": allowed.path(),
                        "initial_prompt": "Run checks"
                    })
                    .to_string(),
                ))
                .expect("create req"),
        )
        .await
        .expect("create res");
    assert_eq!(create_res.status(), StatusCode::CREATED);
    let created = json_body(create_res).await;
    let session_id = created["id"].as_str().expect("session id");
    let interaction_id = created["pending_interactions"][0]["id"]
        .as_str()
        .expect("interaction id");

    let reject_res = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!(
                    "/v1/agents/sessions/{session_id}/interactions/respond"
                ))
                .header("X-Aipa-Token", token)
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({
                        "interaction_id": interaction_id,
                        "approved": false,
                        "deny_reason": "unsafe command"
                    })
                    .to_string(),
                ))
                .expect("reject req"),
        )
        .await
        .expect("reject res");
    assert_eq!(reject_res.status(), StatusCode::OK);
    let reject_json = json_body(reject_res).await;
    assert_eq!(reject_json["status"], "idle");

    let recorded = bridge_state.respond_calls.lock().expect("lock");
    assert_eq!(recorded.len(), 1);
    assert!(!recorded[0].approved);
    assert_eq!(recorded[0].deny_reason.as_deref(), Some("unsafe command"));

    let audit_raw = fs::read_to_string(&audit_path).expect("read audit log");
    assert!(audit_raw.contains("rejected"));
}

#[tokio::test]
async fn unreachable_bridge_returns_503_on_message_send_and_agent_connected_false() {
    let allowed = TempDir::new().expect("allowed dir");
    let audit_path = allowed.path().join("audit.jsonl");
    let token = "test-token";
    let dead_url = unused_loopback_url().await;

    let cfg = build_test_config(
        SecurityProfile::EnterpriseSafe,
        allowed.path().to_path_buf(),
        token,
        dead_url,
        "bridge-sec",
        audit_path,
    );
    let app = build_router(Arc::new(AppState::new(cfg)));

    let cap_res = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/v1/capabilities")
                .header("X-Aipa-Token", token)
                .body(Body::empty())
                .expect("cap req"),
        )
        .await
        .expect("cap res");
    assert_eq!(cap_res.status(), StatusCode::OK);
    let cap_json = json_body(cap_res).await;
    assert_eq!(cap_json["agent_connected"], false);

    let create_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/agents/sessions")
                .header("X-Aipa-Token", token)
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({ "workspace": allowed.path() }).to_string(),
                ))
                .expect("create req"),
        )
        .await
        .expect("create res");
    assert_eq!(create_res.status(), StatusCode::CREATED);
    let created = json_body(create_res).await;
    let session_id = created["id"].as_str().expect("session id");

    let msg_res = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/v1/agents/sessions/{session_id}/messages"))
                .header("X-Aipa-Token", token)
                .header("Content-Type", "application/json")
                .body(Body::from(json!({ "message": "hello" }).to_string()))
                .expect("msg req"),
        )
        .await
        .expect("msg res");
    assert_eq!(msg_res.status(), StatusCode::SERVICE_UNAVAILABLE);
    let err_json = json_body(msg_res).await;
    assert_eq!(err_json["error"], "agent_unavailable");
}

#[tokio::test]
async fn enterprise_safe_sse_stream_sanitizes_summaries_and_stop_resets_session() {
    let allowed = TempDir::new().expect("allowed dir");
    let audit_path = allowed.path().join("audit.jsonl");
    let token = "test-token";
    let secret = "bridge-sec-sse";
    let (bridge_url, _) = spawn_mock_bridge(secret).await;

    let cfg = build_test_config(
        SecurityProfile::EnterpriseSafe,
        allowed.path().to_path_buf(),
        token,
        bridge_url,
        secret,
        audit_path,
    );
    let state = Arc::new(AppState::new(cfg));
    let app = build_router(state.clone());

    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind broker");
    let broker_addr = listener.local_addr().expect("broker addr");
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    let client = reqwest::Client::new();
    let mut sse_res = client
        .get(format!("http://{broker_addr}/v1/state/stream"))
        .header("X-Aipa-Token", token)
        .send()
        .await
        .expect("connect sse");
    assert_eq!(sse_res.status(), StatusCode::OK);

    // Create session with sensitive title and prompt
    let create_res = client
        .post(format!("http://{broker_addr}/v1/agents/sessions"))
        .header("X-Aipa-Token", token)
        .json(&json!({
            "workspace": allowed.path(),
            "title": "org/secret-repo"
        }))
        .send()
        .await
        .expect("create session");
    assert_eq!(create_res.status(), StatusCode::CREATED);
    let created: Value = create_res.json().await.expect("parse create json");
    let session_id = created["id"].as_str().expect("session id").to_string();

    let msg_res = client
        .post(format!(
            "http://{broker_addr}/v1/agents/sessions/{session_id}/messages"
        ))
        .header("X-Aipa-Token", token)
        .json(&json!({ "message": "Inspect src/secrets.rs and run command" }))
        .send()
        .await
        .expect("send message");
    assert_eq!(msg_res.status(), StatusCode::OK);

    // Read SSE chunks until we see the waiting event
    let mut collected = String::new();
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(3);
    while tokio::time::Instant::now() < deadline {
        match tokio::time::timeout(std::time::Duration::from_millis(500), sse_res.chunk()).await {
            Ok(Ok(Some(chunk))) => {
                collected.push_str(&String::from_utf8_lossy(&chunk));
                if collected.contains("\"waiting\"") {
                    break;
                }
            }
            _ => break,
        }
    }

    assert!(collected.contains("\"waiting\""), "SSE output: {collected}");
    assert!(collected.contains("Session requires confirmation"));
    assert!(!collected.contains("secret-repo"));
    assert!(!collected.contains("src/secrets.rs"));
    assert!(!collected.contains("cargo test --workspace"));

    // Stop session resets status to idle and clears pending interactions
    let stop_res = client
        .post(format!(
            "http://{broker_addr}/v1/agents/sessions/{session_id}/stop"
        ))
        .header("X-Aipa-Token", token)
        .send()
        .await
        .expect("stop session");
    assert_eq!(stop_res.status(), StatusCode::OK);
    let stopped: Value = stop_res.json().await.expect("parse stop json");
    assert_eq!(stopped["status"], "idle");
    assert_eq!(
        stopped["pending_interactions"].as_array().map(Vec::len),
        Some(0)
    );
}

#[tokio::test]
async fn antigravity_provider_reports_disconnected_and_returns_503_when_unattached() {
    let allowed = TempDir::new().expect("allowed dir");
    let audit_path = allowed.path().join("audit.jsonl");
    let token = "test-token";

    let mut cfg = build_test_config(
        SecurityProfile::EnterpriseSafe,
        allowed.path().to_path_buf(),
        token,
        String::new(),
        "",
        audit_path,
    );
    cfg.agent_provider = "antigravity".to_string();
    cfg.antigravity_daemon_dir = Some(allowed.path().join("missing-daemon"));

    let app = build_router(Arc::new(AppState::new(cfg)));

    let cap_res = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/v1/capabilities")
                .header("X-Aipa-Token", token)
                .body(Body::empty())
                .expect("cap req"),
        )
        .await
        .expect("cap res");
    assert_eq!(cap_res.status(), StatusCode::OK);
    let cap_json = json_body(cap_res).await;
    assert_eq!(cap_json["agent_provider"], "antigravity");
    assert_eq!(cap_json["agent_connected"], false);

    let create_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/agents/sessions")
                .header("X-Aipa-Token", token)
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({ "workspace": allowed.path() }).to_string(),
                ))
                .expect("create req"),
        )
        .await
        .expect("create res");
    assert_eq!(create_res.status(), StatusCode::SERVICE_UNAVAILABLE);

    let msg_res = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/agents/sessions/missing-session/messages")
                .header("X-Aipa-Token", token)
                .header("Content-Type", "application/json")
                .body(Body::from(json!({ "message": "hello" }).to_string()))
                .expect("msg req"),
        )
        .await
        .expect("msg res");
    assert_eq!(msg_res.status(), StatusCode::SERVICE_UNAVAILABLE);
}

#[tokio::test]
async fn unknown_session_or_interaction_returns_404_and_bridge_secret_mismatch_fails() {
    let allowed = TempDir::new().expect("allowed dir");
    let audit_path = allowed.path().join("audit.jsonl");
    let token = "test-token";
    let (bridge_url, _) = spawn_mock_bridge("expected-secret").await;

    let cfg = build_test_config(
        SecurityProfile::EnterpriseSafe,
        allowed.path().to_path_buf(),
        token,
        bridge_url,
        "wrong-secret",
        audit_path,
    );
    let app = build_router(Arc::new(AppState::new(cfg)));

    // Capabilities sees agent_connected: false when bridge rejects secret with 401
    let cap_res = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/v1/capabilities")
                .header("X-Aipa-Token", token)
                .body(Body::empty())
                .expect("cap req"),
        )
        .await
        .expect("cap res");
    let cap_json = json_body(cap_res).await;
    assert_eq!(cap_json["agent_connected"], false);

    // Unknown session transcript -> 404
    let missing_res = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/v1/agents/sessions/nonexistent/transcript")
                .header("X-Aipa-Token", token)
                .body(Body::empty())
                .expect("missing req"),
        )
        .await
        .expect("missing res");
    assert_eq!(missing_res.status(), StatusCode::NOT_FOUND);

    // Create session then send message with mismatched bridge secret -> 502 Bad Gateway
    let create_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/agents/sessions")
                .header("X-Aipa-Token", token)
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({ "workspace": allowed.path() }).to_string(),
                ))
                .expect("create req"),
        )
        .await
        .expect("create res");
    let created = json_body(create_res).await;
    let session_id = created["id"].as_str().expect("session id");

    let msg_res = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/v1/agents/sessions/{session_id}/messages"))
                .header("X-Aipa-Token", token)
                .header("Content-Type", "application/json")
                .body(Body::from(json!({ "message": "hello" }).to_string()))
                .expect("msg req"),
        )
        .await
        .expect("msg res");
    assert_eq!(msg_res.status(), StatusCode::BAD_GATEWAY);
}

#[tokio::test]
async fn stop_session_calls_bridge_stop_and_allows_subsequent_message() {
    let allowed = TempDir::new().expect("allowed dir");
    let audit_path = allowed.path().join("audit.jsonl");
    let token = "test-token";
    let secret = "bridge-stop-secret";
    let (bridge_url, bridge_state) = spawn_mock_bridge(secret).await;

    let cfg = build_test_config(
        SecurityProfile::EnterpriseSafe,
        allowed.path().to_path_buf(),
        token,
        bridge_url,
        secret,
        audit_path,
    );
    let app = build_router(Arc::new(AppState::new(cfg)));

    let create_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/agents/sessions")
                .header("X-Aipa-Token", token)
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({ "workspace": allowed.path(), "title": "Stop Sync" }).to_string(),
                ))
                .expect("create req"),
        )
        .await
        .expect("create res");
    assert_eq!(create_res.status(), StatusCode::CREATED);
    let created = json_body(create_res).await;
    let session_id = created["id"].as_str().expect("session id").to_string();

    let first_msg = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/v1/agents/sessions/{session_id}/messages"))
                .header("X-Aipa-Token", token)
                .header("Content-Type", "application/json")
                .body(Body::from(json!({ "message": "First prompt" }).to_string()))
                .expect("first msg"),
        )
        .await
        .expect("first msg res");
    assert_eq!(first_msg.status(), StatusCode::OK);
    let first_json = json_body(first_msg).await;
    assert_eq!(first_json["status"], "waiting");

    let stop_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/v1/agents/sessions/{session_id}/stop"))
                .header("X-Aipa-Token", token)
                .body(Body::empty())
                .expect("stop req"),
        )
        .await
        .expect("stop res");
    assert_eq!(stop_res.status(), StatusCode::OK);
    let stop_calls = bridge_state.stop_calls.lock().expect("lock").clone();
    assert_eq!(stop_calls, vec![session_id.clone()]);

    // Subsequent prompt must succeed because bridge waiting state was cleared
    let second_msg = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/v1/agents/sessions/{session_id}/messages"))
                .header("X-Aipa-Token", token)
                .header("Content-Type", "application/json")
                .body(Body::from(json!({ "message": "After stop" }).to_string()))
                .expect("second msg"),
        )
        .await
        .expect("second msg res");
    assert_eq!(second_msg.status(), StatusCode::OK);
}

#[tokio::test]
async fn list_sessions_filters_out_bridge_sessions_outside_allowed_workspaces() {
    let allowed = TempDir::new().expect("allowed dir");
    let outside = TempDir::new().expect("outside dir");
    let audit_path = allowed.path().join("audit.jsonl");
    let token = "test-token";
    let secret = "bridge-filter-secret";
    let (bridge_url, bridge_state) = spawn_mock_bridge(secret).await;

    *bridge_state.seeded_sessions.lock().expect("lock") = vec![
        json!({
            "id": "sess-allowed",
            "title": "Inside",
            "workspace": allowed.path(),
            "status": "idle",
            "pending_interactions": []
        }),
        json!({
            "id": "sess-outside",
            "title": "Outside",
            "workspace": outside.path(),
            "status": "idle",
            "pending_interactions": []
        }),
        json!({
            "id": "sess-traversal",
            "title": "Traversal",
            "workspace": allowed.path().join("..").join(outside.path().file_name().expect("dir")),
            "status": "idle",
            "pending_interactions": []
        }),
    ];

    let cfg = build_test_config(
        SecurityProfile::EnterpriseSafe,
        allowed.path().to_path_buf(),
        token,
        bridge_url,
        secret,
        audit_path,
    );
    let app = build_router(Arc::new(AppState::new(cfg)));

    let res = app
        .oneshot(
            Request::builder()
                .uri("/v1/agents/sessions")
                .header("X-Aipa-Token", token)
                .body(Body::empty())
                .expect("list req"),
        )
        .await
        .expect("list res");
    assert_eq!(res.status(), StatusCode::OK);
    let body = json_body(res).await;
    let sessions = body["sessions"].as_array().expect("sessions array");
    assert_eq!(sessions.len(), 1);
    assert_eq!(sessions[0]["id"], "sess-allowed");
}
