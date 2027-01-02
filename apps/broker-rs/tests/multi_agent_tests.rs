use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tempfile::TempDir;
use tower::ServiceExt;

use aipa_broker::config::{BrokerConfig, SecurityProfile};
use aipa_broker::providers::agent::router::AgentRouter;
use aipa_broker::providers::agent::{
    AgentError, AgentProvider, AgentSession, CreateSessionRequest, RespondInteractionRequest,
    RespondInteractionResponse, SendMessageResponse, SessionStatus, TranscriptMessage,
};
use aipa_broker::security::hash_token;
use aipa_broker::setup_wizard::{SetupAnswers, write_setup_bundle};
use aipa_broker::{AppState, build_router};

const TOKEN: &str = "multi-agent-token";

struct FakeAgent {
    id: &'static str,
    connected: bool,
    sessions: Mutex<Vec<AgentSession>>,
    messages: Mutex<Vec<(String, String)>>,
}

impl FakeAgent {
    fn new(id: &'static str, connected: bool, existing: &[&str]) -> Arc<Self> {
        let sessions = existing
            .iter()
            .map(|sid| session(sid, id, Path::new("/tmp")))
            .collect();
        Arc::new(Self {
            id,
            connected,
            sessions: Mutex::new(sessions),
            messages: Mutex::new(Vec::new()),
        })
    }
}

fn session(id: &str, provider: &str, workspace: &Path) -> AgentSession {
    AgentSession {
        id: id.to_string(),
        title: id.to_string(),
        workspace: workspace.to_path_buf(),
        status: SessionStatus::Idle,
        provider: provider.to_string(),
        pending_interactions: Vec::new(),
        updated_at: String::new(),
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

#[async_trait]
impl AgentProvider for FakeAgent {
    fn provider_id(&self) -> &'static str {
        self.id
    }

    async fn health_check(&self) -> Result<bool, AgentError> {
        Ok(self.connected)
    }

    async fn list_sessions(&self) -> Result<Vec<AgentSession>, AgentError> {
        if !self.connected {
            return Err(AgentError::Unavailable(self.id.to_string()));
        }
        Ok(self.sessions.lock().unwrap().clone())
    }

    async fn create_session(&self, req: CreateSessionRequest) -> Result<AgentSession, AgentError> {
        let mut sessions = self.sessions.lock().unwrap();
        let created = session(
            &format!("{}-new-{}", self.id, sessions.len()),
            self.id,
            &req.workspace,
        );
        sessions.push(created.clone());
        Ok(created)
    }

    async fn get_transcript(
        &self,
        _session_id: &str,
        _limit: Option<usize>,
    ) -> Result<Vec<TranscriptMessage>, AgentError> {
        Ok(Vec::new())
    }

    async fn send_message(
        &self,
        session_id: &str,
        content: String,
    ) -> Result<SendMessageResponse, AgentError> {
        self.messages
            .lock()
            .unwrap()
            .push((session_id.to_string(), content));
        Ok(SendMessageResponse {
            session: session(session_id, self.id, Path::new("/tmp")),
            reply: None,
        })
    }

    async fn stop_session(&self, session_id: &str) -> Result<AgentSession, AgentError> {
        Ok(session(session_id, self.id, Path::new("/tmp")))
    }

    async fn respond_interaction(
        &self,
        _session_id: &str,
        _req: RespondInteractionRequest,
    ) -> Result<RespondInteractionResponse, AgentError> {
        Err(AgentError::BadRequest("unused".to_string()))
    }
}

#[tokio::test]
async fn router_merges_sessions_and_routes_each_call_to_the_owning_agent() {
    let copilot = FakeAgent::new("copilot", true, &["work-chat"]);
    let antigravity = FakeAgent::new("antigravity", true, &["personal-chat"]);
    let router = AgentRouter::new(vec![copilot.clone(), antigravity.clone()]);

    let ids: Vec<String> = router
        .list_sessions()
        .await
        .unwrap()
        .into_iter()
        .map(|s| s.id)
        .collect();
    assert_eq!(ids, vec!["work-chat", "personal-chat"]);

    router
        .send_message("personal-chat", "hola".to_string())
        .await
        .unwrap();
    router
        .send_message("work-chat", "hello".to_string())
        .await
        .unwrap();
    assert_eq!(antigravity.messages.lock().unwrap().len(), 1);
    assert_eq!(copilot.messages.lock().unwrap().len(), 1);

    let created = router
        .create_session_for_agent(
            Some("antigravity"),
            CreateSessionRequest {
                workspace: PathBuf::from("/tmp"),
                title: None,
                initial_prompt: None,
                model: None,
            },
        )
        .await
        .unwrap();
    assert_eq!(created.provider, "antigravity");
    router
        .send_message(&created.id, "follow-up".to_string())
        .await
        .unwrap();
    assert_eq!(antigravity.messages.lock().unwrap().len(), 2);

    assert!(matches!(
        router.send_message("missing", String::new()).await,
        Err(AgentError::SessionNotFound(_))
    ));
}

#[tokio::test]
async fn router_rejects_duplicate_session_ids_across_agents() {
    let copilot = FakeAgent::new("copilot", true, &["duplicate"]);
    let antigravity = FakeAgent::new("antigravity", true, &["duplicate"]);
    let router = AgentRouter::new(vec![copilot, antigravity]);

    assert!(matches!(
        router.list_sessions().await,
        Err(AgentError::ProviderFailure(_))
    ));
}

#[tokio::test]
async fn router_keeps_working_when_one_agent_is_offline() {
    let copilot = FakeAgent::new("copilot", true, &["work-chat"]);
    let antigravity = FakeAgent::new("antigravity", false, &["personal-chat"]);
    let router = AgentRouter::new(vec![copilot, antigravity]);

    let sessions = router.list_sessions().await.unwrap();
    assert_eq!(sessions.len(), 1);
    assert!(router.health_check().await.unwrap());
    let statuses = router.agent_statuses().await;
    assert_eq!(statuses.len(), 2);
    assert!(statuses[0].connected && statuses[0].default);
    assert!(!statuses[1].connected && !statuses[1].default);
}

#[tokio::test]
async fn single_agent_router_rejects_sessions_the_provider_does_not_list() {
    let agent = FakeAgent::new("antigravity", true, &["allowed"]);
    let router = AgentRouter::new(vec![agent.clone()]);
    assert!(matches!(
        router
            .send_message("not-allowed", "secret".to_string())
            .await,
        Err(AgentError::SessionNotFound(_))
    ));
    assert!(agent.messages.lock().unwrap().is_empty());
}

#[tokio::test]
async fn single_agent_router_reports_an_unavailable_provider() {
    let router = AgentRouter::new(vec![FakeAgent::new("antigravity", false, &[])]);
    assert!(matches!(
        router.get_transcript("session", None).await,
        Err(AgentError::Unavailable(_))
    ));
}

#[tokio::test]
async fn router_rechecks_cached_session_ownership() {
    let agent = FakeAgent::new("antigravity", true, &["allowed"]);
    let router = AgentRouter::new(vec![agent.clone()]);
    router.list_sessions().await.unwrap();
    agent.sessions.lock().unwrap().clear();
    assert!(matches!(
        router.send_message("allowed", "secret".to_string()).await,
        Err(AgentError::SessionNotFound(_))
    ));
    assert!(agent.messages.lock().unwrap().is_empty());
}

fn multi_agent_state(work: &Path, personal: &Path) -> (Arc<AppState>, Arc<FakeAgent>) {
    let antigravity = FakeAgent::new("antigravity", true, &[]);
    let config = BrokerConfig {
        profile: SecurityProfile::EnterpriseSafe,
        agent_provider: "copilot".to_string(),
        enabled_agents: vec!["copilot".to_string(), "antigravity".to_string()],
        agent_workspaces: BTreeMap::from([
            ("copilot".to_string(), vec![work.to_path_buf()]),
            ("antigravity".to_string(), vec![personal.to_path_buf()]),
        ]),
        allowed_workspaces: vec![work.to_path_buf(), personal.to_path_buf()],
        token_hash: hash_token(TOKEN),
        audit_log_path: work.join("audit.jsonl"),
        ..BrokerConfig::default()
    };
    let router = AgentRouter::new(vec![
        FakeAgent::new("copilot", true, &[]),
        antigravity.clone(),
    ]);
    (
        Arc::new(AppState::with_provider(config, Arc::new(router))),
        antigravity,
    )
}

async fn post_session(state: Arc<AppState>, body: Value) -> (StatusCode, Value) {
    let response = build_router(state)
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/agents/sessions")
                .header("X-Aipa-Token", TOKEN)
                .header("content-type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[tokio::test]
async fn create_session_honours_selected_agent_and_its_workspace_allowlist() {
    let work = TempDir::new().unwrap();
    let personal = TempDir::new().unwrap();
    let (state, antigravity) = multi_agent_state(work.path(), personal.path());

    let (status, body) = post_session(
        state.clone(),
        json!({ "workspace": personal.path(), "agent": "antigravity" }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["provider"], "antigravity");

    // The personal agent must not start chats in the company workspace.
    let (status, _) = post_session(
        state.clone(),
        json!({ "workspace": work.path(), "agent": "antigravity" }),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(antigravity.sessions.lock().unwrap().len(), 1);

    let (status, body) = post_session(state.clone(), json!({ "workspace": work.path() })).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["provider"], "copilot");

    let (status, _) = post_session(
        state.clone(),
        json!({ "workspace": personal.path(), "agent": "copilot" }),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, _) = post_session(
        state,
        json!({ "workspace": work.path(), "agent": "claude" }),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn capabilities_lists_every_enabled_agent() {
    let work = TempDir::new().unwrap();
    let personal = TempDir::new().unwrap();
    let (state, _) = multi_agent_state(work.path(), personal.path());
    let response = build_router(state)
        .oneshot(
            Request::builder()
                .uri("/v1/capabilities")
                .header("X-Aipa-Token", TOKEN)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let body: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(body["agent_provider"], "copilot");
    let agents: Vec<&str> = body["agents"]
        .as_array()
        .unwrap()
        .iter()
        .map(|a| a["id"].as_str().unwrap())
        .collect();
    assert_eq!(agents, vec!["copilot", "antigravity"]);
}

#[tokio::test]
async fn workspace_discovery_is_limited_to_the_selected_agent() {
    let work = TempDir::new().unwrap();
    let personal = TempDir::new().unwrap();
    let (state, _) = multi_agent_state(work.path(), personal.path());
    let response = build_router(state)
        .oneshot(
            Request::builder()
                .uri("/v1/agents/workspaces?agent=antigravity")
                .header("X-Aipa-Token", TOKEN)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let body: Value = serde_json::from_slice(&bytes).unwrap();
    let paths: Vec<&str> = body["workspaces"]
        .as_array()
        .unwrap()
        .iter()
        .map(|workspace| workspace["path"].as_str().unwrap())
        .collect();
    assert!(paths.contains(&personal.path().to_str().unwrap()));
    assert!(!paths.contains(&work.path().to_str().unwrap()));
}

#[tokio::test]
async fn tracker_dispatch_cannot_send_items_to_a_non_default_agent_session() {
    let work = TempDir::new().unwrap();
    let personal = TempDir::new().unwrap();
    let copilot = FakeAgent::new("copilot", true, &[]);
    let antigravity = FakeAgent::new("antigravity", true, &[]);
    antigravity.sessions.lock().unwrap().push(session(
        "personal-chat",
        "antigravity",
        personal.path(),
    ));
    let router = AgentRouter::new(vec![copilot, antigravity.clone()]);
    let config = BrokerConfig {
        profile: SecurityProfile::EnterpriseSafe,
        agent_provider: "copilot".to_string(),
        enabled_agents: vec!["copilot".to_string(), "antigravity".to_string()],
        agent_workspaces: BTreeMap::from([
            ("copilot".to_string(), vec![work.path().to_path_buf()]),
            (
                "antigravity".to_string(),
                vec![personal.path().to_path_buf()],
            ),
        ]),
        tracker_provider: "local_markdown".to_string(),
        allowed_workspaces: vec![work.path().to_path_buf(), personal.path().to_path_buf()],
        token_hash: hash_token(TOKEN),
        audit_log_path: work.path().join("audit.jsonl"),
        ..BrokerConfig::default()
    };
    let state = Arc::new(AppState::with_provider(config, Arc::new(router)));
    let response = build_router(state)
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/trackers/items/WORK-1/dispatch")
                .header("X-Aipa-Token", TOKEN)
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({ "session_id": "personal-chat", "action": "tests" }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    assert!(antigravity.messages.lock().unwrap().is_empty());
}

#[tokio::test]
async fn enterprise_artifacts_require_a_visible_antigravity_session() {
    let work = TempDir::new().unwrap();
    let personal = TempDir::new().unwrap();
    let (state, _) = multi_agent_state(work.path(), personal.path());
    for path in [
        "/v1/agents/sessions/hidden/artifacts",
        "/v1/agents/sessions/hidden/artifacts/notes.md",
        "/v1/agents/sessions/hidden/attachments/photo.png",
    ] {
        let response = build_router(state.clone())
            .oneshot(
                Request::builder()
                    .uri(path)
                    .header("X-Aipa-Token", TOKEN)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    let response = build_router(state)
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/agents/sessions/hidden/model")
                .header("X-Aipa-Token", TOKEN)
                .header("content-type", "application/json")
                .body(Body::from(json!({ "model": "gpt-4.1" }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn read_only_sessions_reject_mutations_before_provider_or_local_writes() {
    let workspace = TempDir::new().unwrap();
    let agent = FakeAgent::new("copilot", true, &[]);
    let mut read_only_session = session("readonly", "copilot", workspace.path());
    read_only_session.read_only = true;
    agent.sessions.lock().unwrap().push(read_only_session);
    let config = BrokerConfig {
        allowed_workspaces: vec![workspace.path().to_path_buf()],
        token_hash: hash_token(TOKEN),
        state_dir: Some(workspace.path().join("state")),
        audit_log_path: workspace.path().join("audit.jsonl"),
        ..BrokerConfig::default()
    };
    let state = Arc::new(AppState::with_provider(config, agent.clone()));
    for (method, suffix, body) in [
        ("POST", "messages", json!({"message": "no"})),
        ("POST", "stop", json!({})),
        ("POST", "model", json!({"model": "example"})),
        ("PATCH", "annotations", json!({"pinned": true})),
        ("POST", "fork", json!({})),
        (
            "POST",
            "interactions/respond",
            json!({"interaction_id": "i", "approved": false}),
        ),
    ] {
        let response = build_router(state.clone())
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri(format!("/v1/agents/sessions/readonly/{suffix}"))
                    .header("X-Aipa-Token", TOKEN)
                    .header("content-type", "application/json")
                    .body(Body::from(body.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{suffix}");
    }
    let response = build_router(state.clone())
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/agents/sessions/readonly/attachments")
                .header("X-Aipa-Token", TOKEN)
                .header("content-type", "multipart/form-data; boundary=aipa-test")
                .body(Body::from("--aipa-test--\r\n"))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    assert!(agent.messages.lock().unwrap().is_empty());
    assert!(!state.config.models_file_path().exists());
    assert!(!state.config.annotations_file_path().exists());
}

#[test]
fn config_rejects_unknown_agents_and_env_enables_extra_agents() {
    let workspace = TempDir::new().unwrap();
    assert!(BrokerConfig::default().validate_agents().is_err());
    let mut config = BrokerConfig {
        allowed_workspaces: vec![workspace.path().to_path_buf()],
        ..BrokerConfig::default()
    };
    config
        .apply_env_with(|key| match key {
            "AIPA_AGENT_PROVIDER" => Some("antigravity".to_string()),
            _ => None,
        })
        .unwrap();
    assert_eq!(config.enabled_agent_ids(), vec!["antigravity"]);
    assert!(config.validate_agents().is_ok());

    config.enabled_agents = vec!["copilot".to_string()];
    assert!(config.validate_agents().is_err());
    config.enabled_agents.clear();
    config.profile = SecurityProfile::Personal;
    assert!(config.validate_agents().is_ok());

    config.agent_provider = "claude".to_string();
    config.enabled_agents.clear();
    assert!(config.validate_agents().is_ok());

    config.enabled_agents.push("unknown-agent".to_string());
    assert!(config.validate_agents().is_err());
}

#[test]
fn enterprise_safe_rejects_cli_agents_without_confinement_and_approval_gates() {
    let workspace = TempDir::new().unwrap();
    let mut config = BrokerConfig {
        agent_provider: "claude".to_string(),
        allowed_workspaces: vec![workspace.path().to_path_buf()],
        ..BrokerConfig::default()
    };
    assert!(config.validate_agents().is_err());

    config.profile = SecurityProfile::Personal;
    assert!(config.validate_agents().is_ok());
}

#[test]
fn setup_wizard_writes_multi_agent_config_and_validates_agent_workspaces() {
    let output = TempDir::new().unwrap();
    let work = TempDir::new().unwrap();
    let personal = TempDir::new().unwrap();
    let outside = TempDir::new().unwrap();

    let answers = |agent_ws: PathBuf| SetupAnswers {
        profile: SecurityProfile::EnterpriseSafe,
        agent_provider: "copilot,antigravity".to_string(),
        tracker_provider: "none".to_string(),
        workspaces: vec![work.path().to_path_buf(), personal.path().to_path_buf()],
        bind_addr: "127.0.0.1:8765".to_string(),
        network_mode: "loopback".to_string(),
        public_host: None,
        ntfy_topic: None,
        whisper_model_path: None,
        agent_workspaces: BTreeMap::from([
            ("copilot".to_string(), vec![work.path().to_path_buf()]),
            ("antigravity".to_string(), vec![agent_ws]),
        ]),
    };

    assert!(write_setup_bundle(output.path(), &answers(outside.path().to_path_buf())).is_err());

    let outcome =
        write_setup_bundle(output.path(), &answers(personal.path().to_path_buf())).unwrap();
    let config = BrokerConfig::from_toml_file(&outcome.config_path).unwrap();
    assert_eq!(config.enabled_agent_ids(), vec!["copilot", "antigravity"]);
    assert_eq!(
        config.agent_workspace_allowlist("antigravity").unwrap(),
        &[personal.path().canonicalize().unwrap()]
    );
    let env_raw = std::fs::read_to_string(&outcome.env_path).unwrap();
    assert!(env_raw.contains("AIPA_ENABLED_AGENTS='copilot,antigravity'"));
    assert!(env_raw.contains("AIPA_AGENT_WORKSPACES_ANTIGRAVITY="));
    assert!(env_raw.contains("AIPA_AGENT_WORKSPACES_COPILOT="));
    assert!(outcome.pairing_uri.contains("agent=copilot&"));
}

#[test]
fn agent_workspace_allowlist_scopes_the_provider_and_must_narrow_the_global_one() {
    let work = TempDir::new().unwrap();
    let personal = TempDir::new().unwrap();
    let outside = TempDir::new().unwrap();
    let mut config = BrokerConfig {
        agent_provider: "copilot".to_string(),
        enabled_agents: vec!["antigravity".to_string()],
        allowed_workspaces: vec![work.path().to_path_buf(), personal.path().to_path_buf()],
        agent_workspaces: BTreeMap::from([
            ("copilot".to_string(), vec![work.path().to_path_buf()]),
            (
                "antigravity".to_string(),
                vec![personal.path().to_path_buf()],
            ),
        ]),
        ..BrokerConfig::default()
    };
    assert!(config.validate_agents().is_ok());

    // Providers list, continue and approve chats only inside their scoped allowlist.
    assert_eq!(
        config.scoped_to_agent("antigravity").allowed_workspaces,
        vec![personal.path().to_path_buf()]
    );
    assert_eq!(
        config.scoped_to_agent("copilot").allowed_workspaces,
        vec![work.path().to_path_buf()]
    );

    config.agent_workspaces.insert(
        "antigravity".to_string(),
        vec![outside.path().to_path_buf()],
    );
    assert!(config.validate_agents().is_err());
}

#[test]
fn multi_agent_config_requires_disjoint_explicit_roots_in_every_profile() {
    let root = TempDir::new().unwrap();
    let work = root.path().join("work");
    let nested = work.join("nested");
    let personal = root.path().join("personal");
    std::fs::create_dir_all(&nested).unwrap();
    std::fs::create_dir(&personal).unwrap();
    let mut config = BrokerConfig {
        enabled_agents: vec!["antigravity".to_string()],
        allowed_workspaces: vec![root.path().to_path_buf()],
        agent_workspaces: BTreeMap::from([
            ("github-copilot".to_string(), vec![work.clone()]),
            ("antigravity".to_string(), vec![personal.clone()]),
        ]),
        ..BrokerConfig::default()
    };
    assert!(config.validate_agents().is_ok());
    assert_eq!(
        config.agent_workspace_allowlist("copilot").unwrap(),
        std::slice::from_ref(&work)
    );
    config.profile = SecurityProfile::Personal;
    assert!(config.validate_agents().is_ok());

    config.agent_workspaces.insert("antigravity".into(), vec![]);
    assert!(config.validate_agents().is_err());
    config.agent_workspaces.remove("antigravity");
    assert!(config.validate_agents().is_err());
    config
        .agent_workspaces
        .insert("antigravity".into(), vec![nested]);
    assert!(config.validate_agents().is_err());
    config
        .agent_workspaces
        .insert("antigravity".into(), vec![work.clone()]);
    assert!(config.validate_agents().is_err());
    config
        .agent_workspaces
        .insert("antigravity".into(), vec![personal]);
    config.agent_workspaces.insert("copilot".into(), vec![work]);
    assert!(config.validate_agents().is_err());
}

#[cfg(unix)]
#[test]
fn multi_agent_config_rejects_symlinked_overlapping_roots() {
    let root = TempDir::new().unwrap();
    let work = root.path().join("work");
    let link = root.path().join("personal");
    std::fs::create_dir(&work).unwrap();
    std::os::unix::fs::symlink(&work, &link).unwrap();
    let config = BrokerConfig {
        enabled_agents: vec!["antigravity".to_string()],
        allowed_workspaces: vec![root.path().to_path_buf()],
        agent_workspaces: BTreeMap::from([
            ("copilot".to_string(), vec![work]),
            ("antigravity".to_string(), vec![link]),
        ]),
        ..BrokerConfig::default()
    };
    assert!(config.validate_agents().is_err());
}

#[test]
fn setup_rejects_missing_agent_roots_before_writing_files() {
    let output = TempDir::new().unwrap();
    let workspace = TempDir::new().unwrap();
    let answers = SetupAnswers {
        profile: SecurityProfile::EnterpriseSafe,
        agent_provider: "copilot,antigravity".to_string(),
        tracker_provider: "none".to_string(),
        workspaces: vec![workspace.path().to_path_buf()],
        bind_addr: "127.0.0.1:8765".to_string(),
        network_mode: "loopback".to_string(),
        public_host: None,
        ntfy_topic: None,
        whisper_model_path: None,
        agent_workspaces: BTreeMap::new(),
    };
    assert!(write_setup_bundle(output.path(), &answers).is_err());
    assert!(!output.path().join(".env").exists());
    assert!(!output.path().join("aipa.toml").exists());
}
