use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use axum::body::Body;
use axum::extract::{Path as AxumPath, State as AxumState};
use axum::http::{HeaderMap, Request, StatusCode};
use axum::routing::post;
use axum::{Json, Router};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tempfile::TempDir;
use tokio::net::TcpListener;
use tower::ServiceExt;

use aipa_broker::config::BrokerConfig;
use aipa_broker::providers::agent::antigravity::AntigravityProvider;
use aipa_broker::providers::agent::antigravity_discovery::{
    DiscoveryOptions, discover_credentials,
};
use aipa_broker::providers::agent::{
    AgentError, AgentProvider, CreateSessionRequest, RespondInteractionRequest, SessionStatus,
};
use aipa_broker::security::hash_token;
use aipa_broker::{AppState, build_router};

#[derive(Debug, Clone)]
struct RecordedRpcCall {
    method: String,
    csrf_token: Option<String>,
    payload: Value,
}

#[derive(Debug, Default)]
struct MockLsState {
    expected_csrf: String,
    calls: Mutex<Vec<RecordedRpcCall>>,
    trajectories: Mutex<Value>,
    steps_by_cascade: Mutex<HashMap<String, Vec<Value>>>,
    fail_cancel_invocation: Mutex<bool>,
    next_cascade_id: Mutex<usize>,
}

async fn handle_ls_rpc(
    AxumState(state): AxumState<Arc<MockLsState>>,
    AxumPath(method): AxumPath<String>,
    headers: HeaderMap,
    Json(payload): Json<Value>,
) -> Result<Json<Value>, StatusCode> {
    let provided_csrf = headers
        .get("x-codeium-csrf-token")
        .and_then(|v| v.to_str().ok())
        .map(ToString::to_string);

    state.calls.lock().expect("lock").push(RecordedRpcCall {
        method: method.clone(),
        csrf_token: provided_csrf.clone(),
        payload: payload.clone(),
    });

    if provided_csrf.as_deref() != Some(state.expected_csrf.as_str()) {
        return Err(StatusCode::UNAUTHORIZED);
    }

    match method.as_str() {
        "GetAllCascadeTrajectories" => {
            let body = state.trajectories.lock().expect("lock").clone();
            Ok(Json(body))
        }
        "GetCascadeTrajectorySteps" => {
            let cascade_id = payload["cascadeId"].as_str().unwrap_or_default();
            let offset = payload["stepOffset"].as_u64().unwrap_or(0) as usize;
            let guard = state.steps_by_cascade.lock().expect("lock");
            let steps = guard.get(cascade_id).cloned().unwrap_or_default();
            let sliced = if offset < steps.len() {
                steps[offset..].to_vec()
            } else {
                Vec::new()
            };
            Ok(Json(json!({ "steps": sliced })))
        }
        "StartCascade" => {
            let mut next = state.next_cascade_id.lock().expect("lock");
            *next += 1;
            Ok(Json(json!({ "cascadeId": format!("cascade-{}", *next) })))
        }
        "SendUserCascadeMessage" => Ok(Json(json!({}))),
        "CancelCascadeInvocation" => {
            if *state.fail_cancel_invocation.lock().expect("lock") {
                Ok(Json(json!({
                    "code": "unimplemented",
                    "message": "CancelCascadeInvocation not supported"
                })))
            } else {
                Ok(Json(json!({})))
            }
        }
        "ForceStopCascadeTree" => Ok(Json(json!({}))),
        "HandleCascadeUserInteraction" => Ok(Json(json!({}))),
        _ => Err(StatusCode::NOT_FOUND),
    }
}

async fn spawn_mock_ls(csrf: &str) -> (u16, String, Arc<MockLsState>) {
    let state = Arc::new(MockLsState {
        expected_csrf: csrf.to_string(),
        trajectories: Mutex::new(json!({ "trajectorySummaries": {} })),
        ..Default::default()
    });
    let app = Router::new()
        .route(
            "/exa.language_server_pb.LanguageServerService/{method}",
            post(handle_ls_rpc),
        )
        .with_state(state.clone());

    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind mock ls");
    let addr = listener.local_addr().expect("mock ls addr");
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    (addr.port(), format!("http://{addr}"), state)
}

#[tokio::test]
async fn broker_rejects_direct_access_to_an_existing_outside_session() {
    let daemon_dir = TempDir::new().unwrap();
    let allowed = TempDir::new().unwrap();
    let outside = TempDir::new().unwrap();
    let (port, _, ls_state) = spawn_mock_ls("csrf-secret").await;
    fs::write(
        daemon_dir.path().join("hub_test.json"),
        json!({ "httpPort": port, "csrfToken": "csrf-secret" }).to_string(),
    )
    .unwrap();
    *ls_state.trajectories.lock().unwrap() = json!({
        "trajectorySummaries": {
            "hidden": {
                "status": "CASCADE_RUN_STATUS_IDLE",
                "workspaces": [{ "workspaceFolderAbsoluteUri": format!("file://{}", outside.path().display()) }]
            },
            "allowed": {
                "status": "CASCADE_RUN_STATUS_IDLE",
                "workspaces": [{ "workspaceFolderAbsoluteUri": format!("file://{}", allowed.path().display()) }]
            }
        }
    });
    let config = BrokerConfig {
        agent_provider: "antigravity".to_string(),
        allowed_workspaces: vec![allowed.path().to_path_buf()],
        antigravity_daemon_dir: Some(daemon_dir.path().to_path_buf()),
        token_hash: hash_token("test-token"),
        audit_log_path: daemon_dir.path().join("audit.jsonl"),
        ..BrokerConfig::default()
    };
    let state = Arc::new(AppState::new(config));
    for (method, path, body) in [
        ("GET", "/v1/agents/sessions/hidden/transcript", ""),
        (
            "POST",
            "/v1/agents/sessions/hidden/messages",
            r#"{"message":"secret"}"#,
        ),
    ] {
        let response = build_router(state.clone())
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri(path)
                    .header("X-Aipa-Token", "test-token")
                    .header("content-type", "application/json")
                    .body(Body::from(body))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND, "{path}");
        let body = response.into_body().collect().await.unwrap().to_bytes();
        let body: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(body["error"], "not_found");
    }
    assert!(
        ls_state
            .calls
            .lock()
            .unwrap()
            .iter()
            .all(|call| call.method != "GetCascadeTrajectorySteps"
                && call.method != "SendUserCascadeMessage")
    );
    let response = build_router(state)
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/agents/sessions/allowed/messages")
                .header("X-Aipa-Token", "test-token")
                .header("content-type", "application/json")
                .body(Body::from(r#"{"message":"allowed"}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
}

async fn unused_port() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind ephemeral port");
    listener.local_addr().expect("local addr").port()
}

#[tokio::test]
async fn discovers_newest_listening_hub_file_and_skips_stale_ports() {
    let daemon_dir = TempDir::new().expect("daemon dir");
    let dead_port = unused_port().await;
    let (live_port, live_url, _ls_state) = spawn_mock_ls("csrf-secret-123").await;

    // Write stale file pointing to closed port, then newer live file.
    fs::write(
        daemon_dir.path().join("hub_stale.json"),
        json!({
            "httpPort": dead_port,
            "csrfToken": "stale-token"
        })
        .to_string(),
    )
    .expect("write stale hub file");

    thread::sleep(Duration::from_millis(25));

    fs::write(
        daemon_dir.path().join("hub_test.json"),
        json!({
            "httpPort": live_port,
            "csrfToken": "csrf-secret-123"
        })
        .to_string(),
    )
    .expect("write live hub file");

    let creds = discover_credentials(&DiscoveryOptions {
        daemon_dir: Some(daemon_dir.path().to_path_buf()),
        ..Default::default()
    })
    .await
    .expect("discover live credentials");

    assert_eq!(creds.base_url, live_url);
    assert_eq!(creds.csrf_token, "csrf-secret-123");

    let cfg = BrokerConfig {
        agent_provider: "antigravity".to_string(),
        antigravity_daemon_dir: Some(daemon_dir.path().to_path_buf()),
        ..BrokerConfig::default()
    };
    let provider = AntigravityProvider::from_config(&cfg);
    assert!(provider.health_check().await.expect("health check"));

    // Missing daemon dir reports disconnected.
    let empty_dir = TempDir::new().expect("empty dir");
    let disconnected = AntigravityProvider::from_config(&BrokerConfig {
        agent_provider: "antigravity".to_string(),
        antigravity_daemon_dir: Some(empty_dir.path().to_path_buf()),
        ..BrokerConfig::default()
    });
    assert!(!disconnected.health_check().await.expect("health check"));
}

#[tokio::test]
async fn list_sessions_filters_workspaces_and_elevates_waiting_steps() {
    let allowed = TempDir::new().expect("allowed dir");
    let outside = TempDir::new().expect("outside dir");
    let daemon_dir = TempDir::new().expect("daemon dir");
    let (port, _, ls_state) = spawn_mock_ls("csrf-list").await;

    fs::write(
        daemon_dir.path().join("hub_list.json"),
        json!({ "httpPort": port, "csrfToken": "csrf-list" }).to_string(),
    )
    .expect("write hub file");

    let allowed_uri = format!("file://{}", allowed.path().display());
    let outside_uri = format!("file://{}", outside.path().display());

    *ls_state.trajectories.lock().expect("lock") = json!({
        "trajectorySummaries": {
            "cascade-running": {
                "summary": "Deploy check",
                "status": "CASCADE_RUN_STATUS_RUNNING",
                "trajectoryId": "traj-run-1",
                "stepCount": 2,
                "lastModifiedTime": "2026-12-07T23:10:00Z",
                "workspaces": [{ "workspaceFolderAbsoluteUri": allowed_uri }]
            },
            "cascade-idle": {
                "summary": "",
                "status": "CASCADE_RUN_STATUS_IDLE",
                "lastModifiedTime": "2026-12-07T22:00:00Z",
                "workspaces": [{ "workspaceFolderAbsoluteUri": allowed_uri }]
            },
            "cascade-subagent": {
                "summary": "",
                "status": "CASCADE_RUN_STATUS_IDLE",
                "lastModifiedTime": "2026-12-07T22:30:00Z",
                "workspaces": [{ "workspaceFolderAbsoluteUri": allowed_uri }],
                "trajectoryMetadata": {
                    "parentConversationId": "cascade-running",
                    "nestingDepth": 1,
                    "subagentSpec": {
                        "typeName": "research",
                        "role": "Test Runner Subagent"
                    }
                }
            },
            "cascade-outside": {
                "summary": "Outside project",
                "status": "CASCADE_RUN_STATUS_RUNNING",
                "lastModifiedTime": "2026-12-07T23:20:00Z",
                "workspaces": [{ "workspaceFolderAbsoluteUri": outside_uri }]
            }
        }
    });

    ls_state.steps_by_cascade.lock().expect("lock").insert(
        "cascade-running".to_string(),
        vec![
            json!({
                "type": "CORTEX_STEP_TYPE_USER_INPUT",
                "status": "CORTEX_STEP_STATUS_DONE",
                "userInput": { "userResponse": "Run cleanup" }
            }),
            json!({
                "type": "CORTEX_STEP_TYPE_RUN_COMMAND",
                "status": "CORTEX_STEP_STATUS_WAITING",
                "summary": "Run shell command",
                "metadata": {
                    "sourceTrajectoryStepInfo": {
                        "trajectoryId": "traj-run-1",
                        "stepIndex": 1
                    }
                },
                "requestedInteraction": {
                    "runCommand": {
                        "proposedCommandLine": "rm -rf /tmp/build",
                        "cwd": allowed.path()
                    }
                }
            }),
        ],
    );

    let cfg = BrokerConfig {
        agent_provider: "antigravity".to_string(),
        allowed_workspaces: vec![allowed.path().to_path_buf()],
        antigravity_daemon_dir: Some(daemon_dir.path().to_path_buf()),
        ..BrokerConfig::default()
    };
    let provider = AntigravityProvider::from_config(&cfg);
    let sessions = provider.list_sessions().await.expect("list sessions");

    assert_eq!(sessions.len(), 3);
    assert_eq!(sessions[0].id, "cascade-running");
    assert!(!sessions[0].is_subagent);
    assert_eq!(sessions[0].parent_session_id, None);
    assert_eq!(sessions[0].title, "Deploy check");
    assert_eq!(sessions[0].status, SessionStatus::Waiting);
    assert_eq!(sessions[0].pending_interactions.len(), 1);
    assert_eq!(sessions[0].pending_interactions[0].id, "traj-run-1:1");
    assert_eq!(sessions[0].pending_interactions[0].kind, "run_command");
    assert_eq!(
        sessions[0].pending_interactions[0].command.as_deref(),
        Some("rm -rf /tmp/build")
    );
    assert_eq!(sessions[0].pending_interactions[0].risk_level, "high");

    assert_eq!(sessions[1].id, "cascade-subagent");
    assert!(sessions[1].is_subagent);
    assert_eq!(
        sessions[1].parent_session_id.as_deref(),
        Some("cascade-running")
    );
    assert_eq!(sessions[1].title, "Test Runner Subagent");

    assert_eq!(sessions[2].id, "cascade-idle");
    assert_eq!(sessions[2].title, "Session");
    assert_eq!(sessions[2].status, SessionStatus::Idle);
}

#[tokio::test]
async fn get_transcript_parses_user_and_planner_steps_and_skips_empty_planner() {
    let daemon_dir = TempDir::new().expect("daemon dir");
    let (port, _, ls_state) = spawn_mock_ls("csrf-tx").await;
    fs::write(
        daemon_dir.path().join("ls_tx.json"),
        json!({ "httpPort": port, "csrfToken": "csrf-tx" }).to_string(),
    )
    .expect("write ls file");

    ls_state.steps_by_cascade.lock().expect("lock").insert(
        "cascade-tx".to_string(),
        vec![
            json!({
                "type": "CORTEX_STEP_TYPE_USER_INPUT",
                "metadata": { "createdAt": "2026-12-07T20:00:00Z", "stepIndex": 0 },
                "userInput": { "userResponse": "Explain the module" }
            }),
            json!({
                "type": "CORTEX_STEP_TYPE_PLANNER_RESPONSE",
                "metadata": { "createdAt": "2026-12-07T20:00:01Z", "stepIndex": 1 },
                "plannerResponse": { "toolCalls": [{ "name": "read_file" }] }
            }),
            json!({
                "type": "CORTEX_STEP_TYPE_PLANNER_RESPONSE",
                "metadata": { "createdAt": "2026-12-07T20:00:02Z", "stepIndex": 2 },
                "plannerResponse": {
                    "response": "Draft answer",
                    "modifiedResponse": "Final clean answer"
                }
            }),
            json!({
                "type": "CORTEX_STEP_TYPE_USER_INPUT",
                "metadata": { "createdAt": "2026-12-07T20:00:03Z", "stepIndex": 3 },
                "userInput": { "items": [{ "text": "Follow up" }] }
            }),
            json!({
                "type": "CORTEX_STEP_TYPE_PLANNER_RESPONSE",
                "metadata": { "createdAt": "2026-12-07T20:00:04Z", "stepIndex": 4 },
                "plannerResponse": { "response": "Follow up answer" }
            }),
        ],
    );

    let provider = AntigravityProvider::from_config(&BrokerConfig {
        agent_provider: "antigravity".to_string(),
        antigravity_daemon_dir: Some(daemon_dir.path().to_path_buf()),
        ..BrokerConfig::default()
    });

    let all = provider
        .get_transcript("cascade-tx", None)
        .await
        .expect("full transcript");
    assert_eq!(all.len(), 4);
    assert_eq!(all[0].role, "user");
    assert_eq!(all[0].content, "Explain the module");
    assert_eq!(all[1].role, "assistant");
    assert_eq!(all[1].content, "Final clean answer");
    assert_eq!(all[2].role, "user");
    assert_eq!(all[2].content, "Follow up");
    assert_eq!(all[3].role, "assistant");
    assert_eq!(all[3].content, "Follow up answer");

    let limited = provider
        .get_transcript("cascade-tx", Some(2))
        .await
        .expect("limited transcript");
    assert_eq!(limited.len(), 2);
    assert_eq!(limited[0].content, "Follow up");
    assert_eq!(limited[1].content, "Follow up answer");
}

#[tokio::test]
async fn create_send_stop_and_respond_interaction_emit_exact_rpcs_and_headers() {
    let allowed = TempDir::new().expect("allowed dir");
    let outside = TempDir::new().expect("outside dir");
    let daemon_dir = TempDir::new().expect("daemon dir");
    let (port, _, ls_state) = spawn_mock_ls("csrf-rpc-99").await;

    fs::write(
        daemon_dir.path().join("hub_rpc.json"),
        json!({ "httpPort": port, "csrfToken": "csrf-rpc-99" }).to_string(),
    )
    .expect("write hub file");

    let cfg = BrokerConfig {
        agent_provider: "antigravity".to_string(),
        allowed_workspaces: vec![allowed.path().to_path_buf()],
        antigravity_daemon_dir: Some(daemon_dir.path().to_path_buf()),
        ..BrokerConfig::default()
    };
    let provider = AntigravityProvider::from_config(&cfg);

    // Reject outside workspace
    let bad_create = provider
        .create_session(CreateSessionRequest {
            workspace: outside.path().to_path_buf(),
            title: Some("Bad".to_string()),
            initial_prompt: None,
            model: None,
        })
        .await;
    assert!(matches!(bad_create, Err(AgentError::BadRequest(_))));

    // Create session with initial_prompt -> StartCascade + SendUserCascadeMessage
    let created = provider
        .create_session(CreateSessionRequest {
            workspace: allowed.path().to_path_buf(),
            title: Some("Native Cascade".to_string()),
            initial_prompt: Some("Start audit".to_string()),
            model: None,
        })
        .await
        .expect("create session");
    assert_eq!(created.id, "cascade-1");
    assert_eq!(created.title, "Native Cascade");

    // Send another message
    let sent = provider
        .send_message("cascade-1", "Check tests".to_string())
        .await
        .expect("send message");
    assert_eq!(sent.session.status, SessionStatus::Running);

    // Stop session -> CancelCascadeInvocation succeeds; then test fallback to ForceStopCascadeTree
    let stopped = provider.stop_session("cascade-1").await.expect("stop");
    assert_eq!(stopped.status, SessionStatus::Idle);

    *ls_state.fail_cancel_invocation.lock().expect("lock") = true;
    let stopped_fallback = provider
        .stop_session("cascade-1")
        .await
        .expect("stop fallback");
    assert_eq!(stopped_fallback.status, SessionStatus::Idle);

    // Respond interaction with traj_id:step_index
    let responded = provider
        .respond_interaction(
            "cascade-1",
            RespondInteractionRequest {
                interaction_id: "traj-7:12".to_string(),
                approved: true,
                deny_reason: None,
                responses: None,
                approval_proof: None,
            },
        )
        .await
        .expect("respond interaction");
    assert!(responded.ok);

    let calls = ls_state.calls.lock().expect("lock").clone();
    assert!(
        calls
            .iter()
            .all(|c| c.csrf_token.as_deref() == Some("csrf-rpc-99"))
    );

    let start_call = calls
        .iter()
        .find(|c| c.method == "StartCascade")
        .expect("StartCascade called");
    let expected_uri = format!(
        "file://{}",
        fs::canonicalize(allowed.path())
            .expect("canonical allowed")
            .display()
    );
    assert_eq!(start_call.payload["workspaceUris"], json!([expected_uri]));

    let msg_calls: Vec<&RecordedRpcCall> = calls
        .iter()
        .filter(|c| c.method == "SendUserCascadeMessage")
        .collect();
    assert_eq!(msg_calls.len(), 2);
    assert_eq!(
        msg_calls[1].payload,
        json!({
            "cascadeId": "cascade-1",
            "items": [{ "text": "Check tests" }],
            "blocking": false
        })
    );

    let cancel_call = calls
        .iter()
        .find(|c| c.method == "CancelCascadeInvocation")
        .expect("CancelCascadeInvocation called");
    assert_eq!(
        cancel_call.payload,
        json!({
            "cascadeId": "cascade-1",
            "killBackgroundTasks": true
        })
    );

    let force_stop_call = calls
        .iter()
        .find(|c| c.method == "ForceStopCascadeTree")
        .expect("ForceStopCascadeTree fallback called");
    assert_eq!(
        force_stop_call.payload,
        json!({ "conversationId": "cascade-1" })
    );

    let interact_call = calls
        .iter()
        .find(|c| c.method == "HandleCascadeUserInteraction")
        .expect("HandleCascadeUserInteraction called");
    assert_eq!(
        interact_call.payload,
        json!({
            "conversationId": "cascade-1",
            "interaction": {
                "trajectoryId": "traj-7",
                "stepIndex": 12,
                "runCommand": { "confirm": true }
            }
        })
    );
}

#[tokio::test]
async fn config_backwards_compat_env_overrides_and_router_wiring() {
    // Legacy TOML without antigravity_* fields parses cleanly
    let mut cfg: BrokerConfig = toml::from_str(
        r#"
profile = "personal"
agent_provider = "antigravity"
"#,
    )
    .expect("parse legacy config");
    assert!(cfg.antigravity_daemon_dir.is_none());
    assert!(cfg.antigravity_ls_addr.is_none());
    assert!(cfg.antigravity_csrf_token.is_none());

    let (port, _, _) = spawn_mock_ls("csrf-env-override").await;
    let addr = format!("127.0.0.1:{port}");
    let custom_daemon = PathBuf::from("/tmp/nonexistent-daemon");

    cfg.apply_env_with(|key| match key {
        "AIPA_ANTIGRAVITY_LS_ADDR" => Some(addr.clone()),
        "AIPA_ANTIGRAVITY_CSRF_TOKEN" => Some("csrf-env-override".to_string()),
        "AIPA_ANTIGRAVITY_DAEMON_DIR" => Some(custom_daemon.display().to_string()),
        _ => None,
    })
    .expect("apply env overrides");

    assert_eq!(cfg.antigravity_ls_addr.as_deref(), Some(addr.as_str()));
    assert_eq!(
        cfg.antigravity_csrf_token.as_deref(),
        Some("csrf-env-override")
    );
    assert_eq!(
        cfg.antigravity_daemon_dir.as_deref(),
        Some(custom_daemon.as_path())
    );

    let token = "router-token";
    cfg.token_hash = hash_token(token);

    let app = build_router(Arc::new(AppState::new(cfg)));
    let res = app
        .oneshot(
            Request::builder()
                .uri("/v1/capabilities")
                .header("X-Aipa-Token", token)
                .body(Body::empty())
                .expect("capabilities req"),
        )
        .await
        .expect("capabilities res");
    assert_eq!(res.status(), StatusCode::OK);
    let bytes = res.into_body().collect().await.expect("collect").to_bytes();
    let json: Value = serde_json::from_slice(&bytes).expect("parse json");
    assert_eq!(json["agent_provider"], "antigravity");
    assert_eq!(json["agent_connected"], true);
}

#[tokio::test]
async fn respond_interaction_handles_permission_ask_question_deploy_and_numeric_id() {
    let allowed = TempDir::new().expect("allowed dir");
    let daemon_dir = TempDir::new().expect("daemon dir");
    let (port, _, ls_state) = spawn_mock_ls("csrf-kinds").await;

    fs::write(
        daemon_dir.path().join("hub_kinds.json"),
        json!({ "httpPort": port, "csrfToken": "csrf-kinds" }).to_string(),
    )
    .expect("write hub file");

    let allowed_uri = format!("file://{}", allowed.path().display());
    *ls_state.trajectories.lock().expect("lock") = json!({
        "trajectorySummaries": {
            "cascade-kinds": {
                "summary": "Multi interaction",
                "status": "CASCADE_RUN_STATUS_RUNNING",
                "trajectoryId": "traj-k",
                "stepCount": 3,
                "lastModifiedTime": "2026-12-07T23:30:00Z",
                "workspaces": [{ "workspaceFolderAbsoluteUri": allowed_uri }]
            }
        }
    });

    ls_state.steps_by_cascade.lock().expect("lock").insert(
        "cascade-kinds".to_string(),
        vec![
            json!({
                "type": "CORTEX_STEP_TYPE_PERMISSION",
                "status": "CORTEX_STEP_STATUS_WAITING",
                "metadata": { "stepIndex": 10 },
                "requestedInteraction": {
                    "permission": {
                        "absolutePathUri": "/etc/hosts",
                        "blockReason": "Access system file"
                    }
                }
            }),
            json!({
                "type": "CORTEX_STEP_TYPE_ASK_QUESTION",
                "status": "CORTEX_STEP_STATUS_WAITING",
                "metadata": { "stepIndex": 11 },
                "requestedInteraction": {
                    "askQuestion": {
                        "questions": [{
                            "question": "Pick target?",
                            "options": [{ "id": "opt-1", "text": "Staging" }]
                        }]
                    }
                }
            }),
            json!({
                "type": "CORTEX_STEP_TYPE_DEPLOY",
                "status": "CORTEX_STEP_STATUS_WAITING",
                "metadata": { "stepIndex": 12 },
                "requestedInteraction": {
                    "deploy": { "title": "Deploy prod" }
                }
            }),
        ],
    );

    let provider = AntigravityProvider::from_config(&BrokerConfig {
        agent_provider: "antigravity".to_string(),
        allowed_workspaces: vec![allowed.path().to_path_buf()],
        antigravity_daemon_dir: Some(daemon_dir.path().to_path_buf()),
        ..BrokerConfig::default()
    });

    let sessions = provider.list_sessions().await.expect("list sessions");
    assert_eq!(sessions[0].status, SessionStatus::Waiting);
    assert_eq!(sessions[0].pending_interactions.len(), 3);
    assert_eq!(sessions[0].pending_interactions[0].kind, "permission");
    assert_eq!(sessions[0].pending_interactions[1].kind, "ask_question");
    assert_eq!(sessions[0].pending_interactions[2].kind, "deploy");

    // Reject permission with deny_reason
    provider
        .respond_interaction(
            "cascade-kinds",
            RespondInteractionRequest {
                interaction_id: "traj-k:10".to_string(),
                approved: false,
                deny_reason: Some("outside repo".to_string()),
                responses: None,
                approval_proof: None,
            },
        )
        .await
        .expect("reject permission");

    // Answer ask_question matching option text
    provider
        .respond_interaction(
            "cascade-kinds",
            RespondInteractionRequest {
                interaction_id: "traj-k:11".to_string(),
                approved: true,
                deny_reason: Some("Staging".to_string()),
                responses: None,
                approval_proof: None,
            },
        )
        .await
        .expect("answer question");

    // Approve deploy using numeric-only interaction_id
    provider
        .respond_interaction(
            "cascade-kinds",
            RespondInteractionRequest {
                interaction_id: "12".to_string(),
                approved: true,
                deny_reason: None,
                responses: None,
                approval_proof: None,
            },
        )
        .await
        .expect("approve deploy");

    let calls = ls_state.calls.lock().expect("lock").clone();
    let interact_calls: Vec<&RecordedRpcCall> = calls
        .iter()
        .filter(|c| c.method == "HandleCascadeUserInteraction")
        .collect();
    assert_eq!(interact_calls.len(), 3);

    assert_eq!(
        interact_calls[0].payload,
        json!({
            "conversationId": "cascade-kinds",
            "interaction": {
                "trajectoryId": "traj-k",
                "stepIndex": 10,
                "permission": {
                    "allow": false,
                    "scope": "PERMISSION_SCOPE_ONCE",
                    "userDenyInstruction": "outside repo"
                }
            }
        })
    );
    assert_eq!(
        interact_calls[1].payload,
        json!({
            "conversationId": "cascade-kinds",
            "interaction": {
                "trajectoryId": "traj-k",
                "stepIndex": 11,
                "askQuestion": {
                    "responses": [{
                        "question": "Pick target?",
                        "options": [{ "id": "opt-1", "text": "Staging" }],
                        "selectedOptionIds": ["opt-1"]
                    }]
                }
            }
        })
    );
    assert_eq!(
        interact_calls[2].payload,
        json!({
            "conversationId": "cascade-kinds",
            "interaction": {
                "trajectoryId": "cascade-kinds",
                "stepIndex": 12,
                "deploy": { "cancel": false }
            }
        })
    );
}

#[test]
fn session_extras_reads_local_paginated_transcript_and_rejects_traversal() {
    let dir = TempDir::new().expect("tempdir");
    let logs = dir
        .path()
        .join("sess-123")
        .join(".system_generated")
        .join("logs");
    fs::create_dir_all(&logs).expect("mkdir");

    let lines = [
        json!({
            "type": "USER_INPUT",
            "source": "USER_EXPLICIT",
            "step_index": 0,
            "created_at": "2026-12-08T01:00:00Z",
            "content": "<USER_REQUEST>\nHola AIPA\n</USER_REQUEST>"
        }),
        json!({
            "type": "PLANNER_RESPONSE",
            "step_index": 1,
            "created_at": "2026-12-08T01:00:05Z",
            "content": "Hello Developer, ready to work."
        }),
        json!({
            "type": "SYSTEM_MESSAGE",
            "step_index": 2,
            "created_at": "2026-12-08T01:00:08Z",
            "content": "<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-08T01:00:08Z content=Seguimos con el deploy\n</SYSTEM_MESSAGE>"
        }),
        json!({
            "type": "PLANNER_RESPONSE",
            "step_index": 3,
            "created_at": "2026-12-08T01:00:10Z",
            "content": "",
            "tool_calls": [{
                "name": "ask_question",
                "args": {
                    "questions": [{
                        "question": "Entorno destino?",
                        "options": ["iPhone", "iPad"],
                        "is_multi_select": true
                    }]
                }
            }]
        }),
    ];
    let body = lines
        .iter()
        .map(serde_json::to_string)
        .collect::<Result<Vec<_>, _>>()
        .expect("json lines")
        .join("\n");
    fs::write(logs.join("transcript.jsonl"), body).expect("write log");

    let page1 =
        aipa_broker::session_extras::read_local_transcript_page(dir.path(), "sess-123", 2, 0)
            .expect("read page 1")
            .expect("some page");
    assert_eq!(page1.total_count, 4);
    assert!(page1.has_more);
    assert_eq!(page1.messages.len(), 2);
    assert_eq!(page1.messages[0].content, "Seguimos con el deploy");
    assert_eq!(page1.messages[1].step_type.as_deref(), Some("QUESTION"));
    assert!(page1.is_running);

    let page2 =
        aipa_broker::session_extras::read_local_transcript_page(dir.path(), "sess-123", 2, 2)
            .expect("read page 2")
            .expect("some page 2");
    assert!(!page2.has_more);
    assert_eq!(page2.messages.len(), 2);
    assert_eq!(page2.messages[0].content, "Hola AIPA");

    assert!(matches!(
        aipa_broker::session_extras::read_local_transcript_page(dir.path(), "../etc", 10, 0),
        Err(AgentError::BadRequest(_))
    ));
}

#[test]
fn session_extras_enforces_artifact_and_attachment_confinement() {
    let dir = TempDir::new().expect("tempdir");
    let brain = dir.path().join("brain");
    let sess_dir = brain.join("sess-art");
    fs::create_dir_all(&sess_dir).expect("mkdir");
    fs::write(sess_dir.join("task.md"), "# Plan\n\n- Paso 1").expect("write md");
    fs::write(sess_dir.join("secret.txt"), "hidden").expect("write txt");

    let list = aipa_broker::session_extras::list_session_artifacts(&brain, "sess-art")
        .expect("list artifacts");
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].name, "task.md");
    assert_eq!(list[0].title, "Plan");

    let detail = aipa_broker::session_extras::read_session_artifact(&brain, "sess-art", "task.md")
        .expect("read artifact");
    assert!(detail.content.contains("Paso 1"));

    assert!(matches!(
        aipa_broker::session_extras::read_session_artifact(&brain, "sess-art", "secret.txt"),
        Err(AgentError::BadRequest(_))
    ));
    assert!(matches!(
        aipa_broker::session_extras::read_session_artifact(&brain, "sess-art", "../task.md"),
        Err(AgentError::BadRequest(_))
    ));

    let att_root = dir.path().join("attachments");
    let saved = aipa_broker::session_extras::save_session_attachment(
        &att_root,
        "sess-art",
        "capture.png",
        b"\x89PNG\r\n\x1a\n",
    )
    .expect("save png");
    assert_eq!(saved.kind, "image");
    let read_back = aipa_broker::session_extras::read_session_attachment(
        &att_root,
        "sess-art",
        &saved.filename,
    )
    .expect("read back");
    assert!(read_back.is_file());

    assert!(matches!(
        aipa_broker::session_extras::save_session_attachment(
            &att_root,
            "sess-art",
            "exploit.sh",
            b"echo hi",
        ),
        Err(AgentError::BadRequest(_))
    ));
}

#[test]
fn session_extras_merges_sqlite_history_filters_workspaces_and_subagents() {
    let dir = TempDir::new().expect("tempdir");
    let ws_ok = dir.path().join("Workspace");
    let ws_other = dir.path().join("OtherOutside");
    fs::create_dir_all(&ws_ok).expect("ws_ok");
    fs::create_dir_all(&ws_other).expect("ws_other");

    let db_path = dir.path().join("conversation_summaries.db");
    let sql = format!(
        "CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT, preview TEXT, step_count INTEGER, last_modified_time TEXT, workspace_uris TEXT, status TEXT, parent_conversation_id TEXT, nesting_depth INTEGER);
         INSERT INTO conversation_summaries VALUES ('c-primary', '', 'Warcraft Logs Performance Analyzer', 142, '2026-12-08 01:10:00', '[\"file://{ok}\"]', 'IDLE', '', 0);
         INSERT INTO conversation_summaries VALUES ('c-subagent', 'Sub', 'worker', 12, '2026-12-08 01:12:00', '[\"file://{ok}\"]', 'IDLE', 'c-primary', 1);
         INSERT INTO conversation_summaries VALUES ('c-outside', 'Outside', 'secret', 5, '2026-12-08 01:15:00', '[\"file://{other}\"]', 'IDLE', '', 0);",
        ok = ws_ok.display(),
        other = ws_other.display(),
    );
    let status = std::process::Command::new("/usr/bin/sqlite3")
        .arg(&db_path)
        .arg(sql)
        .status()
        .expect("sqlite3");
    assert!(status.success());

    let mut models = std::collections::HashMap::new();
    models.insert("c-primary".to_string(), "hydrogen".to_string());
    let sessions = aipa_broker::session_extras::read_antigravity_db_sessions(
        &db_path,
        dir.path(),
        &[ws_ok],
        &models,
    );
    assert_eq!(sessions.len(), 2);
    let primary = sessions
        .iter()
        .find(|s| s.id == "c-primary")
        .expect("primary");
    assert_eq!(primary.title, "Warcraft Logs Performance Analyzer");
    assert!(!primary.is_subagent);
    assert_eq!(primary.step_count, 142);
    assert_eq!(primary.model.as_deref(), Some("hydrogen"));

    let sub = sessions.iter().find(|s| s.id == "c-subagent").expect("sub");
    assert!(sub.is_subagent);
    assert_eq!(sub.parent_session_id.as_deref(), Some("c-primary"));
}
