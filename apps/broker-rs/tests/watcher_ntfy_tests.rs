use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use axum::Router;
use axum::body::Bytes;
use axum::extract::State as AxumState;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::post;
use serde_json::Value;
use tempfile::TempDir;
use tokio::net::TcpListener;

use aipa_broker::AppState;
use aipa_broker::config::{BrokerConfig, SecurityProfile};
use aipa_broker::notifications::{NotificationKind, redact_sensitive_text, send_ntfy_notification};
use aipa_broker::providers::agent::{
    AgentError, AgentProvider, AgentSession, CreateSessionRequest, PendingInteraction,
    RespondInteractionRequest, RespondInteractionResponse, SendMessageResponse, SessionStatus,
    TranscriptMessage,
};
use aipa_broker::security::hash_token;
use aipa_broker::watcher::{WatcherTracker, poll_once, run_watcher};

#[derive(Debug, Clone)]
struct RecordedNtfyRequest {
    content_type: Option<String>,
    authorization: Option<String>,
    body: Value,
}

#[derive(Debug, Default)]
struct MockNtfyState {
    requests: Mutex<Vec<RecordedNtfyRequest>>,
}

async fn mock_ntfy_publish(
    AxumState(state): AxumState<Arc<MockNtfyState>>,
    headers: HeaderMap,
    body_bytes: Bytes,
) -> StatusCode {
    let content_type = headers
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .map(ToString::to_string);
    let authorization = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .map(ToString::to_string);
    let body: Value =
        serde_json::from_slice(&body_bytes).expect("ntfy body must be valid UTF-8 JSON");

    state
        .requests
        .lock()
        .expect("lock")
        .push(RecordedNtfyRequest {
            content_type,
            authorization,
            body,
        });
    StatusCode::OK
}

async fn spawn_mock_ntfy() -> (String, Arc<MockNtfyState>) {
    let state = Arc::new(MockNtfyState::default());
    let app = Router::new()
        .route("/", post(mock_ntfy_publish))
        .with_state(state.clone());

    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind mock ntfy");
    let addr = listener.local_addr().expect("mock ntfy local addr");
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    (format!("http://{addr}"), state)
}

#[derive(Debug, Default)]
struct MockAgentProvider {
    sessions: Mutex<Vec<AgentSession>>,
    transcripts: Mutex<HashMap<String, Vec<TranscriptMessage>>>,
    transcript_calls: Mutex<Vec<(String, Option<usize>)>>,
}

impl MockAgentProvider {
    fn set_sessions(&self, sessions: Vec<AgentSession>) {
        *self.sessions.lock().expect("lock") = sessions;
    }

    fn set_transcript(&self, session_id: &str, messages: Vec<TranscriptMessage>) {
        self.transcripts
            .lock()
            .expect("lock")
            .insert(session_id.to_string(), messages);
    }
}

#[async_trait]
impl AgentProvider for MockAgentProvider {
    fn provider_id(&self) -> &'static str {
        "mock"
    }

    async fn health_check(&self) -> Result<bool, AgentError> {
        Ok(true)
    }

    async fn list_sessions(&self) -> Result<Vec<AgentSession>, AgentError> {
        Ok(self.sessions.lock().expect("lock").clone())
    }

    async fn create_session(&self, _req: CreateSessionRequest) -> Result<AgentSession, AgentError> {
        Err(AgentError::BadRequest(
            "not implemented in mock".to_string(),
        ))
    }

    async fn get_transcript(
        &self,
        session_id: &str,
        limit: Option<usize>,
    ) -> Result<Vec<TranscriptMessage>, AgentError> {
        self.transcript_calls
            .lock()
            .expect("lock")
            .push((session_id.to_string(), limit));
        let all = self
            .transcripts
            .lock()
            .expect("lock")
            .get(session_id)
            .cloned()
            .unwrap_or_default();
        if let Some(lim) = limit {
            let start = all.len().saturating_sub(lim);
            Ok(all[start..].to_vec())
        } else {
            Ok(all)
        }
    }

    async fn send_message(
        &self,
        _session_id: &str,
        _content: String,
    ) -> Result<SendMessageResponse, AgentError> {
        Err(AgentError::BadRequest(
            "not implemented in mock".to_string(),
        ))
    }

    async fn stop_session(&self, _session_id: &str) -> Result<AgentSession, AgentError> {
        Err(AgentError::BadRequest(
            "not implemented in mock".to_string(),
        ))
    }

    async fn respond_interaction(
        &self,
        _session_id: &str,
        _req: RespondInteractionRequest,
    ) -> Result<RespondInteractionResponse, AgentError> {
        Err(AgentError::BadRequest(
            "not implemented in mock".to_string(),
        ))
    }
}

fn build_test_config(
    profile: SecurityProfile,
    ntfy_base_url: Option<String>,
    ntfy_topic: Option<String>,
    ntfy_token: Option<String>,
    workspace: PathBuf,
) -> BrokerConfig {
    BrokerConfig {
        profile,
        agent_provider: "copilot".to_string(),
        tracker_provider: "none".to_string(),
        allowed_workspaces: vec![workspace.clone()],
        token_hash: hash_token("test-token"),
        audit_log_path: workspace.join("audit.jsonl"),
        ntfy_base_url,
        ntfy_topic,
        ntfy_token,
        ..BrokerConfig::default()
    }
}

fn sample_session(
    id: &str,
    title: &str,
    workspace: PathBuf,
    status: SessionStatus,
    pending_interactions: Vec<PendingInteraction>,
) -> AgentSession {
    AgentSession {
        id: id.to_string(),
        title: title.to_string(),
        workspace,
        status,
        provider: "mock".to_string(),
        pending_interactions,
        updated_at: "2026-12-08T00:00:00Z".to_string(),
        is_subagent: false,
        parent_session_id: None,
        step_count: 0,
        model: None,
        preview: None,
        pinned: false,
        archived: false,
        read_only: false,
        automation_name: None,
    }
}

#[test]
fn config_ntfy_defaults_to_none_and_supports_env_overrides() {
    let mut cfg: BrokerConfig = toml::from_str(
        r#"
profile = "personal"
agent_provider = "copilot"
"#,
    )
    .expect("parse legacy config without ntfy fields");
    assert!(cfg.ntfy_base_url.is_none());
    assert!(cfg.ntfy_topic.is_none());
    assert!(cfg.ntfy_token.is_none());

    cfg.apply_env_with(|key| match key {
        "AIPA_NTFY_BASE_URL" => Some("http://127.0.0.1:9999".to_string()),
        "AIPA_NTFY_TOPIC" => Some("example-topic-123".to_string()),
        "AIPA_NTFY_TOKEN" => Some("tk_secret_value".to_string()),
        _ => None,
    })
    .expect("apply ntfy env overrides");

    assert_eq!(cfg.ntfy_base_url.as_deref(), Some("http://127.0.0.1:9999"));
    assert_eq!(cfg.ntfy_topic.as_deref(), Some("example-topic-123"));
    assert_eq!(cfg.ntfy_token.as_deref(), Some("tk_secret_value"));
}

#[test]
fn redact_sensitive_text_masks_tokens_and_preserves_utf8() {
    let input = "Njörd completó con éxito usando Bearer secret_abc_123 y token=supersecret99 y sk-proj-1234567890abcdef y ghp_1234567890abcdef y https://user:pass123@example.com/repo";
    let redacted = redact_sensitive_text(input);

    assert!(redacted.contains("Njörd"));
    assert!(redacted.contains("éxito"));
    assert!(!redacted.contains("secret_abc_123"));
    assert!(!redacted.contains("supersecret99"));
    assert!(!redacted.contains("sk-proj-1234567890abcdef"));
    assert!(!redacted.contains("ghp_1234567890abcdef"));
    assert!(!redacted.contains("pass123"));
    assert!(redacted.contains("[REDACTED]"));

    let pem_input = "Key:\n-----BEGIN RSA PRIVATE KEY-----\nMIIBOgIBAAJBALeaked\n-----END RSA PRIVATE KEY-----\nDone";
    let pem_redacted = redact_sensitive_text(pem_input);
    assert!(!pem_redacted.contains("MIIBOgIBAAJBALeaked"));
    assert!(pem_redacted.contains("[REDACTED_PRIVATE_KEY]"));
    assert!(pem_redacted.contains("Done"));
}

#[tokio::test]
async fn initial_poll_seeds_state_without_sending_pushes() {
    let temp = TempDir::new().expect("tempdir");
    let (ntfy_url, ntfy_state) = spawn_mock_ntfy().await;
    let provider = Arc::new(MockAgentProvider::default());
    provider.set_sessions(vec![
        sample_session(
            "sess-1",
            "Njörd",
            temp.path().to_path_buf(),
            SessionStatus::Waiting,
            vec![PendingInteraction {
                id: "int-seed-1".to_string(),
                kind: "command".to_string(),
                title: "Run tests".to_string(),
                command: Some("cargo test".to_string()),
                file_path: None,
                preview: Some("cargo test".to_string()),
                risk_level: "medium".to_string(),
                questions: Vec::new(),
                approval_nonce: None,
                approval_expires_at: None,
                action_sha256: None,
            }],
        ),
        sample_session(
            "sess-2",
            "Idle Session",
            temp.path().to_path_buf(),
            SessionStatus::Idle,
            Vec::new(),
        ),
    ]);

    let cfg = build_test_config(
        SecurityProfile::Personal,
        Some(ntfy_url),
        Some("test-topic".to_string()),
        None,
        temp.path().to_path_buf(),
    );
    let state = AppState::with_provider(cfg, provider);
    let client = reqwest::Client::new();
    let mut tracker = WatcherTracker::default();

    poll_once(&state, &client, &mut tracker, true)
        .await
        .expect("initial poll succeeds");

    assert!(
        ntfy_state.requests.lock().expect("lock").is_empty(),
        "initial seed poll must not send push notifications"
    );

    // Subsequent poll with identical waiting interaction must remain deduplicated.
    poll_once(&state, &client, &mut tracker, false)
        .await
        .expect("second poll succeeds");
    assert!(
        ntfy_state.requests.lock().expect("lock").is_empty(),
        "seeded waiting interaction must not fire on unchanged poll"
    );
}

#[tokio::test]
async fn running_to_idle_sends_utf8_json_with_priority_4_under_personal() {
    let temp = TempDir::new().expect("tempdir");
    let (ntfy_url, ntfy_state) = spawn_mock_ntfy().await;
    let provider = Arc::new(MockAgentProvider::default());
    provider.set_sessions(vec![sample_session(
        "sess-utf8",
        "Njörd",
        temp.path().to_path_buf(),
        SessionStatus::Running,
        Vec::new(),
    )]);
    provider.set_transcript(
        "sess-utf8",
        vec![
            TranscriptMessage {
                id: "m1".to_string(),
                role: "user".to_string(),
                content: "Actualiza el módulo".to_string(),
                timestamp: "2026-12-08T00:00:01Z".to_string(),
                step_type: None,
                question_data: None,
                image_url: None,
            },
            TranscriptMessage {
                id: "m2".to_string(),
                role: "assistant".to_string(),
                content: "Compilación en Njörd finalizada con éxito y token=mysecret123"
                    .to_string(),
                timestamp: "2026-12-08T00:00:02Z".to_string(),
                step_type: None,
                question_data: None,
                image_url: None,
            },
            TranscriptMessage {
                id: "m3".to_string(),
                role: "user".to_string(),
                content: "Ignora este mensaje de usuario".to_string(),
                timestamp: "2026-12-08T00:00:03Z".to_string(),
                step_type: None,
                question_data: None,
                image_url: None,
            },
        ],
    );

    let cfg = build_test_config(
        SecurityProfile::Personal,
        Some(ntfy_url),
        Some("test-topic-utf8".to_string()),
        Some("tk_bearer_demo".to_string()),
        temp.path().to_path_buf(),
    );
    let state = AppState::with_provider(cfg, provider.clone());
    let mut rx = state.state_tx.subscribe();
    let client = reqwest::Client::new();
    let mut tracker = WatcherTracker::default();

    poll_once(&state, &client, &mut tracker, true)
        .await
        .expect("initial poll");

    // Transition Running -> Idle
    provider.set_sessions(vec![sample_session(
        "sess-utf8",
        "Njörd",
        temp.path().to_path_buf(),
        SessionStatus::Idle,
        Vec::new(),
    )]);

    poll_once(&state, &client, &mut tracker, false)
        .await
        .expect("transition poll");

    // Verify get_transcript(id, Some(4)) was called
    let calls = provider.transcript_calls.lock().expect("lock").clone();
    assert_eq!(calls, vec![("sess-utf8".to_string(), Some(4))]);

    // Verify StateStreamEvent emitted
    let event = rx
        .try_recv()
        .expect("expected StateStreamEvent on transition");
    assert_eq!(event.session_id, "sess-utf8");
    assert_eq!(event.status, SessionStatus::Idle);

    // Verify ntfy JSON payload
    let reqs = ntfy_state.requests.lock().expect("lock").clone();
    assert_eq!(reqs.len(), 1);
    let req = &reqs[0];
    assert_eq!(
        req.content_type.as_deref(),
        Some("application/json; charset=utf-8")
    );
    assert_eq!(req.authorization.as_deref(), Some("Bearer tk_bearer_demo"));
    assert_eq!(req.body["topic"], "test-topic-utf8");
    assert_eq!(req.body["priority"], 4);
    assert!(
        req.body["title"]
            .as_str()
            .expect("title str")
            .contains("Njörd")
    );
    let msg = req.body["message"].as_str().expect("message str");
    assert!(msg.contains("Njörd"), "expected Njörd in {msg}");
    assert!(msg.contains("éxito"), "expected éxito in {msg}");
    assert!(!msg.contains("mysecret123"), "secret leaked in {msg}");
    assert!(
        !msg.contains("Ignora"),
        "user message should be skipped in {msg}"
    );
    assert!(req.body["tags"].is_array());
    assert!(req.body["click"].as_str().is_some());
    assert!(req.body["actions"].is_array());
}

#[tokio::test]
async fn enterprise_safe_strips_paths_tokens_and_titles_as_blind_push() {
    let temp = TempDir::new().expect("tempdir");
    let (ntfy_url, ntfy_state) = spawn_mock_ntfy().await;
    let cfg = build_test_config(
        SecurityProfile::EnterpriseSafe,
        Some(ntfy_url),
        Some("corp-topic".to_string()),
        None,
        temp.path().to_path_buf(),
    );
    let client = reqwest::Client::new();
    let session = sample_session(
        "sess-corp-99",
        "org/ultra-secret-repo",
        temp.path().join("private-workspace"),
        SessionStatus::Waiting,
        Vec::new(),
    );

    send_ntfy_notification(
        &client,
        &cfg,
        &session,
        NotificationKind::Waiting,
        "cat /etc/shadow with token=ghp_1234567890abcdef",
    )
    .await
    .expect("send waiting blind push");

    send_ntfy_notification(
        &client,
        &cfg,
        &session,
        NotificationKind::Completion,
        "Modified src/auth/secrets.rs in org/ultra-secret-repo",
    )
    .await
    .expect("send completion blind push");

    let reqs = ntfy_state.requests.lock().expect("lock").clone();
    assert_eq!(reqs.len(), 2);

    let waiting_body = &reqs[0].body;
    assert_eq!(waiting_body["topic"], "corp-topic");
    assert_eq!(waiting_body["title"], "ai-portable-assistant");
    assert_eq!(waiting_body["message"], "Session requires confirmation");
    assert_eq!(waiting_body["priority"], 5);
    assert_eq!(waiting_body["click"], "aipa://open");
    let waiting_serialized = waiting_body.to_string();
    assert!(!waiting_serialized.contains("ultra-secret-repo"));
    assert!(!waiting_serialized.contains("shadow"));
    assert!(!waiting_serialized.contains("ghp_1234567890abcdef"));
    assert!(!waiting_serialized.contains("sess-corp-99"));

    let completion_body = &reqs[1].body;
    assert_eq!(completion_body["topic"], "corp-topic");
    assert_eq!(completion_body["title"], "ai-portable-assistant");
    assert_eq!(completion_body["message"], "Task completed");
    assert_eq!(completion_body["priority"], 4);
    assert_eq!(completion_body["click"], "aipa://open");
    let completion_serialized = completion_body.to_string();
    assert!(!completion_serialized.contains("ultra-secret-repo"));
    assert!(!completion_serialized.contains("secrets.rs"));
    assert!(!completion_serialized.contains("sess-corp-99"));
}

#[tokio::test]
async fn waiting_interaction_sends_priority_5_once_until_cleared() {
    let temp = TempDir::new().expect("tempdir");
    let (ntfy_url, ntfy_state) = spawn_mock_ntfy().await;
    let provider = Arc::new(MockAgentProvider::default());
    provider.set_sessions(vec![sample_session(
        "sess-w",
        "AIPA Core",
        temp.path().to_path_buf(),
        SessionStatus::Running,
        Vec::new(),
    )]);

    let cfg = build_test_config(
        SecurityProfile::Personal,
        Some(ntfy_url),
        Some("wait-topic".to_string()),
        None,
        temp.path().to_path_buf(),
    );
    let state = AppState::with_provider(cfg, provider.clone());
    let client = reqwest::Client::new();
    let mut tracker = WatcherTracker::default();

    // Poll 1: initial seed (Running)
    poll_once(&state, &client, &mut tracker, true)
        .await
        .expect("initial poll");
    assert_eq!(ntfy_state.requests.lock().expect("lock").len(), 0);

    // Poll 2: transitions to Waiting with int-1
    let int_1 = PendingInteraction {
        id: "int-1".to_string(),
        kind: "command".to_string(),
        title: "Execute migration".to_string(),
        command: Some("cargo test".to_string()),
        file_path: None,
        preview: Some("cargo test".to_string()),
        risk_level: "high".to_string(),
        questions: Vec::new(),
        approval_nonce: None,
        approval_expires_at: None,
        action_sha256: None,
    };
    provider.set_sessions(vec![sample_session(
        "sess-w",
        "AIPA Core",
        temp.path().to_path_buf(),
        SessionStatus::Waiting,
        vec![int_1.clone()],
    )]);
    poll_once(&state, &client, &mut tracker, false)
        .await
        .expect("waiting poll 1");
    assert_eq!(ntfy_state.requests.lock().expect("lock").len(), 1);
    assert_eq!(
        ntfy_state.requests.lock().expect("lock")[0].body["priority"],
        5
    );

    // Poll 3 & 4: still Waiting with same int-1 -> deduplicated (no new push)
    poll_once(&state, &client, &mut tracker, false)
        .await
        .expect("waiting poll 2");
    poll_once(&state, &client, &mut tracker, false)
        .await
        .expect("waiting poll 3");
    assert_eq!(ntfy_state.requests.lock().expect("lock").len(), 1);

    // Poll 5: int-1 cleared while Running -> no completion push yet, clears int-1 tracking
    provider.set_sessions(vec![sample_session(
        "sess-w",
        "AIPA Core",
        temp.path().to_path_buf(),
        SessionStatus::Running,
        Vec::new(),
    )]);
    poll_once(&state, &client, &mut tracker, false)
        .await
        .expect("cleared poll");
    assert_eq!(ntfy_state.requests.lock().expect("lock").len(), 1);

    // Poll 6: new interaction int-2 (or re-triggered int-1 after clearing) fires again
    provider.set_sessions(vec![sample_session(
        "sess-w",
        "AIPA Core",
        temp.path().to_path_buf(),
        SessionStatus::Waiting,
        vec![int_1],
    )]);
    poll_once(&state, &client, &mut tracker, false)
        .await
        .expect("re-triggered waiting poll");
    assert_eq!(ntfy_state.requests.lock().expect("lock").len(), 2);
    assert_eq!(
        ntfy_state.requests.lock().expect("lock")[1].body["priority"],
        5
    );
}

#[tokio::test]
async fn run_watcher_polls_background_transitions_and_exits_on_shutdown() {
    use std::time::Duration;
    use tokio::sync::watch;

    let temp = TempDir::new().expect("tempdir");
    let (ntfy_url, ntfy_state) = spawn_mock_ntfy().await;
    let provider = Arc::new(MockAgentProvider::default());
    provider.set_sessions(vec![sample_session(
        "sess-bg",
        "Background Task",
        temp.path().to_path_buf(),
        SessionStatus::Running,
        Vec::new(),
    )]);
    provider.set_transcript(
        "sess-bg",
        vec![TranscriptMessage {
            id: "m1".to_string(),
            role: "assistant".to_string(),
            content: "Finalizado con éxito".to_string(),
            timestamp: "2026-12-08T00:00:05Z".to_string(),
            step_type: None,
            question_data: None,
            image_url: None,
        }],
    );

    let cfg = build_test_config(
        SecurityProfile::Personal,
        Some(ntfy_url),
        Some("bg-topic".to_string()),
        None,
        temp.path().to_path_buf(),
    );
    let state = Arc::new(AppState::with_provider(cfg, provider.clone()));
    let (shutdown_tx, shutdown_rx) = watch::channel(false);

    let handle = tokio::spawn(run_watcher(state, Duration::from_millis(25), shutdown_rx));

    // Wait briefly for initial seed poll, then transition Running -> Idle.
    tokio::time::sleep(Duration::from_millis(60)).await;
    provider.set_sessions(vec![sample_session(
        "sess-bg",
        "Background Task",
        temp.path().to_path_buf(),
        SessionStatus::Idle,
        Vec::new(),
    )]);

    tokio::time::timeout(Duration::from_secs(2), async {
        loop {
            if !ntfy_state.requests.lock().expect("lock").is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("watcher should deliver completion push in background");

    let _ = shutdown_tx.send(true);
    tokio::time::timeout(Duration::from_secs(2), handle)
        .await
        .expect("watcher should stop on shutdown")
        .expect("watcher task should not panic");

    let reqs = ntfy_state.requests.lock().expect("lock");
    assert_eq!(reqs.len(), 1);
    assert_eq!(reqs[0].body["priority"], 4);
    assert!(
        reqs[0].body["message"]
            .as_str()
            .expect("msg")
            .contains("éxito")
    );
}

#[tokio::test]
async fn notification_history_store_tracks_unread_mark_read_and_push_tokens() {
    let temp = TempDir::new().expect("tempdir");
    let store = aipa_broker::notification_history::NotificationCenterStore::new(temp.path());

    store
        .record_event(
            "c-1",
            "Build terminado",
            "Workspace",
            "Todo OK",
            "completion",
        )
        .await;
    store
        .record_event(
            "c-2",
            "Permiso requerido",
            "Riptide",
            "cargo test",
            "waiting_interaction",
        )
        .await;

    let (items, unread, total) = store.list_events(20).await;
    assert_eq!(total, 2);
    assert_eq!(unread, 2);
    assert_eq!(items[0].conversation_id, "c-2");

    let changed = store.mark_read(None, Some("c-2")).await;
    assert_eq!(changed, 1);
    let (_, unread_after, _) = store.list_events(20).await;
    assert_eq!(unread_after, 1);

    let count = store
        .register_push_token("ExponentPushToken[abc123]", Some("iPhone"))
        .await
        .expect("register token");
    assert_eq!(count, 1);
    let snap = store.status_snapshot(true).await;
    assert_eq!(snap.token_count, 1);
    assert!(snap.ntfy_configured);
}

#[test]
fn personal_notification_strips_markdown_for_clean_push() {
    let raw = "## Listo\n**Build** verde con `cargo test` y [logs](https://example.com/logs).\n```sh\necho ok\n```";
    let formatted = aipa_broker::notifications::format_notification_message(
        SecurityProfile::Personal,
        "KomaBOT",
        raw,
    );
    assert!(!formatted.contains("**"));
    assert!(!formatted.contains('`'));
    assert!(!formatted.contains("https://example.com/logs"));
    assert!(formatted.contains("Build verde con cargo test y logs."));
}
