use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::time::Duration;

use async_trait::async_trait;
use chrono::Utc;
use reqwest::{Client, StatusCode};
use serde_json::{Map, Value, json};
use tokio::sync::RwLock;
use tracing::warn;

use crate::config::BrokerConfig;
use crate::providers::agent::antigravity_discovery::{
    AntigravityCredentials, DiscoveryOptions, discover_credentials,
};
use crate::providers::agent::{
    AgentError, AgentProvider, AgentSession, CreateSessionRequest, InteractionQuestion,
    PendingInteraction, QuotaModelItem, QuotaResponse, RespondInteractionRequest,
    RespondInteractionResponse, SendMessageResponse, SessionStatus, TranscriptMessage,
};
use crate::security::resolve_safe_workspace;
use crate::session_extras::{
    TranscriptPage, default_antigravity_brain_dir, default_antigravity_db_path,
    default_models_file_path, load_conversation_models, read_antigravity_db_sessions,
    read_local_transcript_page, save_conversation_model,
};

const CSRF_HEADER: &str = "x-codeium-csrf-token";
const HEALTH_TIMEOUT: Duration = Duration::from_secs(2);
const RPC_TIMEOUT: Duration = Duration::from_secs(3);
const SEND_MESSAGE_TIMEOUT: Duration = Duration::from_secs(4);
const TAIL_STEP_COUNT: u64 = 25;

const CONFIRM_FIELD_MAP: &[(&str, &str)] = &[
    ("open_browser_url", "openBrowserUrl"),
    ("run_extension_code", "runExtensionCode"),
    ("execute_browser_javascript", "executeBrowserJavascript"),
    ("capture_browser_screenshot", "captureBrowserScreenshot"),
    ("click_browser_pixel", "clickBrowserPixel"),
];

#[derive(Debug, Clone)]
struct CachedQuestion {
    question: String,
    option_items: Vec<(String, String)>,
    is_multi_select: bool,
}

#[derive(Debug, Clone)]
struct CachedInteraction {
    kind: String,
    command: Option<String>,
    questions: Vec<CachedQuestion>,
}

#[derive(Debug, Clone)]
struct CachedSessionMeta {
    title: String,
    workspace: PathBuf,
}

/// Native Antigravity 2.0 Language Server adapter implementing `AgentProvider`.
pub struct AntigravityProvider {
    discovery: DiscoveryOptions,
    allowed_workspaces: Vec<PathBuf>,
    models_file_path: PathBuf,
    client: Client,
    pending_cache: RwLock<HashMap<String, CachedInteraction>>,
    session_meta_cache: RwLock<HashMap<String, CachedSessionMeta>>,
}

impl Default for AntigravityProvider {
    fn default() -> Self {
        Self::new(None)
    }
}

impl AntigravityProvider {
    /// Construct an Antigravity provider with an optional explicit hub URL override.
    #[must_use]
    pub fn new(hub_url: Option<String>) -> Self {
        let normalized = hub_url
            .map(|u| u.trim().trim_end_matches('/').to_string())
            .filter(|u| !u.is_empty());

        Self::with_options(
            DiscoveryOptions {
                hub_url: normalized,
                ..DiscoveryOptions::default()
            },
            Vec::new(),
        )
    }

    /// Construct an Antigravity provider bound to `BrokerConfig` settings.
    #[must_use]
    pub fn from_config(config: &BrokerConfig) -> Self {
        let mut provider = Self::with_options(
            DiscoveryOptions {
                hub_url: None,
                ls_addr: config.antigravity_ls_addr.clone(),
                csrf_token: config.antigravity_csrf_token.clone(),
                daemon_dir: config.antigravity_daemon_dir.clone(),
            },
            config.allowed_workspaces.clone(),
        );
        provider.models_file_path = config.models_file_path();
        provider
    }

    /// Construct an Antigravity provider with explicit discovery options and allowed workspaces.
    #[must_use]
    pub fn with_options(discovery: DiscoveryOptions, allowed_workspaces: Vec<PathBuf>) -> Self {
        let client = Client::builder()
            .connect_timeout(HEALTH_TIMEOUT)
            .build()
            .unwrap_or_else(|_| Client::new());

        Self {
            discovery,
            allowed_workspaces,
            models_file_path: default_models_file_path(),
            client,
            pending_cache: RwLock::new(HashMap::new()),
            session_meta_cache: RwLock::new(HashMap::new()),
        }
    }

    async fn resolve_credentials(&self) -> Result<AntigravityCredentials, AgentError> {
        discover_credentials(&self.discovery)
            .await
            .ok_or_else(|| AgentError::Unavailable("antigravity hub is not connected".to_string()))
    }

    async fn post_rpc(&self, method: &str, payload: &Value) -> Result<Value, AgentError> {
        self.post_rpc_with_timeout(method, payload, RPC_TIMEOUT)
            .await
    }

    async fn post_rpc_with_timeout(
        &self,
        method: &str,
        payload: &Value,
        timeout: Duration,
    ) -> Result<Value, AgentError> {
        let creds = self.resolve_credentials().await?;
        self.post_rpc_creds(&creds, method, payload, timeout).await
    }

    async fn post_rpc_creds(
        &self,
        creds: &AntigravityCredentials,
        method: &str,
        payload: &Value,
        timeout: Duration,
    ) -> Result<Value, AgentError> {
        let url = format!(
            "{}/exa.language_server_pb.LanguageServerService/{method}",
            creds.base_url
        );

        let resp = self
            .client
            .post(url)
            .header(CSRF_HEADER, &creds.csrf_token)
            .timeout(timeout)
            .json(payload)
            .send()
            .await
            .map_err(map_transport_error)?;

        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();

        if !status.is_success() {
            if matches!(
                status,
                StatusCode::BAD_GATEWAY
                    | StatusCode::SERVICE_UNAVAILABLE
                    | StatusCode::GATEWAY_TIMEOUT
            ) {
                return Err(AgentError::Unavailable(format!(
                    "antigravity language server returned HTTP {status}: {body}"
                )));
            }
            if let Ok(parsed) = serde_json::from_str::<Value>(&body)
                && let Some(err) = check_rpc_error(method, &parsed)
            {
                return Err(err);
            }
            return Err(AgentError::ProviderFailure(format!(
                "antigravity RPC {method} returned HTTP {status}: {body}"
            )));
        }

        if body.trim().is_empty() {
            return Ok(Value::Object(Map::new()));
        }

        let parsed: Value = serde_json::from_str(&body).map_err(|err| {
            AgentError::ProviderFailure(format!("invalid JSON from antigravity {method}: {err}"))
        })?;

        if let Some(err) = check_rpc_error(method, &parsed) {
            return Err(err);
        }

        Ok(parsed)
    }

    async fn fetch_tail_interactions(
        &self,
        creds: &AntigravityCredentials,
        cascade_id: &str,
        summary: &Value,
    ) -> Vec<PendingInteraction> {
        let step_count = summary
            .get("stepCount")
            .and_then(Value::as_u64)
            .unwrap_or(0);
        let step_offset = step_count.saturating_sub(TAIL_STEP_COUNT);
        let summary_traj_id = summary.get("trajectoryId").and_then(Value::as_str);

        let steps_res = match self
            .post_rpc_creds(
                creds,
                "GetCascadeTrajectorySteps",
                &json!({
                    "cascadeId": cascade_id,
                    "stepOffset": step_offset,
                }),
                RPC_TIMEOUT,
            )
            .await
        {
            Ok(res) => res,
            Err(err) => {
                warn!(
                    cascade_id,
                    error = %err,
                    "failed to fetch tail trajectory steps for running Antigravity session"
                );
                return Vec::new();
            }
        };

        let Some(steps) = steps_res.get("steps").and_then(Value::as_array) else {
            return Vec::new();
        };

        let mut interactions = Vec::new();
        let mut cache_updates = Vec::new();

        for (idx, step) in steps.iter().enumerate() {
            let abs_idx = extract_step_index(step, step_offset + idx as u64);
            if let Some((pending, cached)) = normalize_waiting_step(step, abs_idx, summary_traj_id)
            {
                cache_updates.push((
                    interaction_cache_key(cascade_id, &pending.id),
                    abs_idx,
                    cached,
                ));
                interactions.push(pending);
            }
        }

        if !cache_updates.is_empty() {
            let mut guard = self.pending_cache.write().await;
            for (full_key, step_idx, cached) in cache_updates {
                guard.insert(full_key, cached.clone());
                guard.insert(
                    interaction_cache_key(cascade_id, &step_idx.to_string()),
                    cached,
                );
            }
        }

        interactions
    }

    async fn cached_session_meta(&self, session_id: &str) -> CachedSessionMeta {
        let guard = self.session_meta_cache.read().await;
        guard
            .get(session_id)
            .cloned()
            .unwrap_or_else(|| CachedSessionMeta {
                title: "Session".to_string(),
                workspace: PathBuf::new(),
            })
    }

    async fn store_session_meta(&self, session_id: &str, title: String, workspace: PathBuf) {
        let mut guard = self.session_meta_cache.write().await;
        guard.insert(
            session_id.to_string(),
            CachedSessionMeta { title, workspace },
        );
    }

    async fn send_message_with_creds(
        &self,
        creds: &AntigravityCredentials,
        session_id: &str,
        content: &str,
        model_override: Option<&str>,
    ) -> Result<SendMessageResponse, AgentError> {
        let resolved_model = model_override
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_ascii_lowercase)
            .or_else(|| {
                self.discovery
                    .daemon_dir
                    .is_none()
                    .then(|| load_conversation_models(&self.models_file_path))
                    .and_then(|map| map.get(session_id).cloned())
            });

        if let Some(ref model_tier) = resolved_model
            && self.discovery.daemon_dir.is_none()
        {
            let _ = save_conversation_model(&self.models_file_path, session_id, model_tier);
        }

        let mut payload = json!({
            "cascadeId": session_id,
            "items": [{ "text": content }],
            "blocking": false,
        });

        if let Some(ref tier) = resolved_model {
            let normalized = tier.trim().to_ascii_lowercase();
            let (base, eff_opt) = normalized
                .split_once('@')
                .map_or((normalized.as_str(), None), |(m, e)| (m, Some(e)));
            let placeholder = model_tier_to_placeholder(tier);
            let mut planner_cfg = json!({ "planModel": placeholder });
            if base == "orchestrator" || base.starts_with("orchestrator:") {
                let exec_eff = eff_opt.unwrap_or("medium");
                planner_cfg["planExecuteConfig"] =
                    json!({ "executionModel": model_tier_to_placeholder(&format!("helium@{exec_eff}")) });
            }
            payload["cascadeConfig"] = json!({ "plannerConfig": planner_cfg });
        }

        self.post_rpc_creds(
            creds,
            "SendUserCascadeMessage",
            &payload,
            SEND_MESSAGE_TIMEOUT,
        )
        .await?;

        let meta = self.cached_session_meta(session_id).await;
        let session = AgentSession {
            id: session_id.to_string(),
            title: meta.title,
            workspace: meta.workspace,
            status: SessionStatus::Running,
            provider: self.provider_id().to_string(),
            pending_interactions: Vec::new(),
            updated_at: Utc::now().to_rfc3339(),
            is_subagent: false,
            parent_session_id: None,
            step_count: 0,
            model: resolved_model,
            preview: None,
            pinned: false,
            archived: false,
            read_only: false,
            automation_name: None,
        };

        Ok(SendMessageResponse {
            session,
            reply: None,
        })
    }
}

#[async_trait]
impl AgentProvider for AntigravityProvider {
    fn provider_id(&self) -> &'static str {
        "antigravity"
    }

    async fn health_check(&self) -> Result<bool, AgentError> {
        let Some(creds) = discover_credentials(&self.discovery).await else {
            return Ok(false);
        };

        if self
            .post_rpc_creds(
                &creds,
                "GetAllCascadeTrajectories",
                &json!({}),
                HEALTH_TIMEOUT,
            )
            .await
            .is_ok()
        {
            return Ok(true);
        }

        if self.discovery.hub_url.is_some()
            && let Ok(resp) = self
                .client
                .get(format!("{}/health", creds.base_url))
                .timeout(HEALTH_TIMEOUT)
                .send()
                .await
            && resp.status().is_success()
        {
            return Ok(true);
        }

        Ok(false)
    }

    async fn list_sessions(&self) -> Result<Vec<AgentSession>, AgentError> {
        let creds = self.resolve_credentials().await?;
        let resp = self
            .post_rpc_creds(&creds, "GetAllCascadeTrajectories", &json!({}), RPC_TIMEOUT)
            .await?;

        let models = if self.discovery.daemon_dir.is_none() {
            load_conversation_models(&self.models_file_path)
        } else {
            HashMap::new()
        };

        let mut sessions = Vec::new();
        let mut seen_ids = HashSet::new();

        if let Some(summaries) = resp.get("trajectorySummaries").and_then(Value::as_object) {
            sessions.reserve(summaries.len());
            for (cascade_id, summary) in summaries {
                let raw_workspace = extract_workspace_path(summary);
                let raw_ws_str = raw_workspace.to_string_lossy().to_string();
                let workspace = if !self.allowed_workspaces.is_empty() {
                    match resolve_safe_workspace(&self.allowed_workspaces, &raw_workspace) {
                        Ok(safe_ws) => safe_ws,
                        Err(_) => continue,
                    }
                } else {
                    raw_workspace
                };

                let (mut is_subagent, parent_session_id, subagent_role) =
                    extract_subagent_info(summary);
                if raw_ws_str.contains("worktrees")
                    || raw_ws_str.contains("/branches/")
                    || raw_ws_str.contains("/step-")
                {
                    is_subagent = true;
                }

                let title = summary
                    .get("summary")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .or(subagent_role.as_deref())
                    .unwrap_or("Session")
                    .to_string();

                let mut status =
                    parse_cascade_status(summary.get("status").and_then(Value::as_str));
                let updated_at = summary
                    .get("lastModifiedTime")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToString::to_string)
                    .unwrap_or_else(|| Utc::now().to_rfc3339());

                let pending_interactions = if status == SessionStatus::Running {
                    self.fetch_tail_interactions(&creds, cascade_id, summary)
                        .await
                } else {
                    Vec::new()
                };

                if !pending_interactions.is_empty() {
                    status = SessionStatus::Waiting;
                }

                let step_count = summary
                    .get("stepCount")
                    .and_then(Value::as_u64)
                    .unwrap_or(0);

                self.store_session_meta(cascade_id, title.clone(), workspace.clone())
                    .await;
                seen_ids.insert(cascade_id.clone());

                sessions.push(AgentSession {
                    id: cascade_id.clone(),
                    title,
                    workspace,
                    status,
                    provider: self.provider_id().to_string(),
                    pending_interactions,
                    updated_at,
                    is_subagent,
                    parent_session_id,
                    step_count,
                    model: models.get(cascade_id).cloned(),
                    preview: None,
                    pinned: false,
                    archived: false,
                    read_only: false,
                    automation_name: None,
                });
            }
        }

        if self.discovery.daemon_dir.is_none() {
            let db_sessions = read_antigravity_db_sessions(
                &default_antigravity_db_path(),
                &default_antigravity_brain_dir(),
                &self.allowed_workspaces,
                &models,
            );
            for sess in db_sessions {
                if !seen_ids.contains(&sess.id) {
                    seen_ids.insert(sess.id.clone());
                    self.store_session_meta(&sess.id, sess.title.clone(), sess.workspace.clone())
                        .await;
                    sessions.push(sess);
                }
            }
        }

        sessions.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        Ok(sessions)
    }

    async fn create_session(&self, req: CreateSessionRequest) -> Result<AgentSession, AgentError> {
        let workspace = if !self.allowed_workspaces.is_empty() {
            resolve_safe_workspace(&self.allowed_workspaces, &req.workspace)
                .map_err(|err| AgentError::BadRequest(err.to_string()))?
        } else if req.workspace.as_os_str().is_empty() {
            return Err(AgentError::BadRequest(
                "workspace path cannot be empty".to_string(),
            ));
        } else {
            req.workspace
        };

        let creds = self.resolve_credentials().await?;
        let workspace_uri = format!("file://{}", workspace.display());

        let start_res = self
            .post_rpc_creds(
                &creds,
                "StartCascade",
                &json!({ "workspaceUris": [workspace_uri] }),
                RPC_TIMEOUT,
            )
            .await?;

        let cascade_id = start_res
            .get("cascadeId")
            .or_else(|| start_res.get("cascade_id"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| {
                AgentError::ProviderFailure("StartCascade response missing cascadeId".to_string())
            })?
            .to_string();

        let title = req
            .title
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Session")
            .to_string();

        self.store_session_meta(&cascade_id, title.clone(), workspace.clone())
            .await;

        if let Some(prompt) = req
            .initial_prompt
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let sent = self
                .send_message_with_creds(&creds, &cascade_id, prompt, req.model.as_deref())
                .await?;
            return Ok(sent.session);
        }

        if let Some(ref model) = req.model
            && self.discovery.daemon_dir.is_none()
        {
            let _ = save_conversation_model(&self.models_file_path, &cascade_id, model);
        }

        Ok(AgentSession {
            id: cascade_id,
            title,
            workspace,
            status: SessionStatus::Idle,
            provider: self.provider_id().to_string(),
            pending_interactions: Vec::new(),
            updated_at: Utc::now().to_rfc3339(),
            is_subagent: false,
            parent_session_id: None,
            step_count: 0,
            model: req.model,
            preview: req
                .initial_prompt
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.chars().take(160).collect()),
            pinned: false,
            archived: false,
            read_only: false,
            automation_name: None,
        })
    }

    async fn get_transcript(
        &self,
        session_id: &str,
        limit: Option<usize>,
    ) -> Result<Vec<TranscriptMessage>, AgentError> {
        let page = self.get_transcript_page(session_id, limit, 0).await?;
        Ok(page.messages)
    }

    async fn get_transcript_page(
        &self,
        session_id: &str,
        limit: Option<usize>,
        offset: usize,
    ) -> Result<TranscriptPage, AgentError> {
        let session_id = validate_non_empty(session_id, "session_id")?;

        if self.discovery.daemon_dir.is_none()
            && let Some(page) = read_local_transcript_page(
                &default_antigravity_brain_dir(),
                session_id,
                limit.unwrap_or(20),
                offset,
            )?
        {
            return Ok(page);
        }

        let resp = self
            .post_rpc(
                "GetCascadeTrajectorySteps",
                &json!({
                    "cascadeId": session_id,
                    "stepOffset": 0,
                }),
            )
            .await?;

        let steps = resp
            .get("steps")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or(&[]);

        let mut messages = Vec::new();
        for (idx, step) in steps.iter().enumerate() {
            if let Some(msg) = parse_transcript_step(session_id, idx as u64, step) {
                messages.push(msg);
            }
        }

        let total_count = messages.len();
        let end = total_count.saturating_sub(offset);
        let max = limit.unwrap_or(total_count);
        let start = end.saturating_sub(max);
        let page = if start <= end && end <= total_count {
            messages[start..end].to_vec()
        } else {
            Vec::new()
        };

        Ok(TranscriptPage {
            messages: page,
            total_count,
            has_more: start > 0,
            is_running: false,
            current_action: None,
        })
    }

    async fn send_message(
        &self,
        session_id: &str,
        content: String,
    ) -> Result<SendMessageResponse, AgentError> {
        self.send_message_with_model(session_id, content, None)
            .await
    }

    async fn send_message_with_model(
        &self,
        session_id: &str,
        content: String,
        model: Option<String>,
    ) -> Result<SendMessageResponse, AgentError> {
        let session_id = validate_non_empty(session_id, "session_id")?;
        let trimmed = validate_non_empty(&content, "message content")?;
        let creds = self.resolve_credentials().await?;
        self.send_message_with_creds(&creds, session_id, trimmed, model.as_deref())
            .await
    }

    async fn stop_session(&self, session_id: &str) -> Result<AgentSession, AgentError> {
        let session_id = validate_non_empty(session_id, "session_id")?;
        let creds = self.resolve_credentials().await?;

        let primary = self
            .post_rpc_creds(
                &creds,
                "CancelCascadeInvocation",
                &json!({
                    "cascadeId": session_id,
                    "killBackgroundTasks": true,
                }),
                RPC_TIMEOUT,
            )
            .await;

        if let Err(primary_err) = primary {
            if matches!(primary_err, AgentError::Unavailable(_)) {
                return Err(primary_err);
            }
            self.post_rpc_creds(
                &creds,
                "ForceStopCascadeTree",
                &json!({ "conversationId": session_id }),
                RPC_TIMEOUT,
            )
            .await?;
        }

        let meta = self.cached_session_meta(session_id).await;
        Ok(AgentSession {
            id: session_id.to_string(),
            title: meta.title,
            workspace: meta.workspace,
            status: SessionStatus::Idle,
            provider: self.provider_id().to_string(),
            pending_interactions: Vec::new(),
            updated_at: Utc::now().to_rfc3339(),
            is_subagent: false,
            parent_session_id: None,
            step_count: 0,
            model: None,
            preview: None,
            pinned: false,
            archived: false,
            read_only: false,
            automation_name: None,
        })
    }

    async fn respond_interaction(
        &self,
        session_id: &str,
        req: RespondInteractionRequest,
    ) -> Result<RespondInteractionResponse, AgentError> {
        let session_id = validate_non_empty(session_id, "session_id")?;
        let (traj_id, step_index) = parse_interaction_id(&req.interaction_id, session_id)?;
        let creds = self.resolve_credentials().await?;

        let cached = {
            let guard = self.pending_cache.read().await;
            guard
                .get(&interaction_cache_key(session_id, &req.interaction_id))
                .or_else(|| guard.get(&interaction_cache_key(session_id, &step_index.to_string())))
                .cloned()
        };

        let interaction = build_interaction_payload(
            &traj_id,
            step_index,
            cached.as_ref(),
            req.approved,
            req.deny_reason.as_deref(),
            req.responses.as_deref(),
        );

        self.post_rpc_creds(
            &creds,
            "HandleCascadeUserInteraction",
            &json!({
                "conversationId": session_id,
                "interaction": interaction,
            }),
            SEND_MESSAGE_TIMEOUT,
        )
        .await?;

        {
            let mut guard = self.pending_cache.write().await;
            guard.remove(&interaction_cache_key(session_id, &req.interaction_id));
            guard.remove(&interaction_cache_key(session_id, &step_index.to_string()));
        }

        let meta = self.cached_session_meta(session_id).await;
        Ok(RespondInteractionResponse {
            ok: true,
            session: AgentSession {
                id: session_id.to_string(),
                title: meta.title,
                workspace: meta.workspace,
                status: SessionStatus::Idle,
                provider: self.provider_id().to_string(),
                pending_interactions: Vec::new(),
                updated_at: Utc::now().to_rfc3339(),
                is_subagent: false,
                parent_session_id: None,
                step_count: 0,
                model: None,
                preview: None,
                pinned: false,
                archived: false,
                read_only: false,
                automation_name: None,
            },
            reply: None,
        })
    }

    async fn update_annotations(
        &self,
        session_id: &str,
        title: Option<&str>,
        pinned: Option<bool>,
        archived: Option<bool>,
    ) -> Result<(), AgentError> {
        let session_id = validate_non_empty(session_id, "session_id")?;
        let mut annotations = Map::new();
        if let Some(t) = title {
            let trimmed = t.trim();
            if !trimmed.is_empty() {
                annotations.insert("title".to_string(), Value::String(trimmed.to_string()));
            }
        }
        if let Some(p) = pinned {
            annotations.insert("pinned".to_string(), Value::Bool(p));
        }
        if let Some(a) = archived {
            annotations.insert("archived".to_string(), Value::Bool(a));
        }
        if annotations.is_empty() {
            return Ok(());
        }
        if let Ok(creds) = self.resolve_credentials().await {
            let payload = json!({
                "cascadeId": session_id,
                "annotations": Value::Object(annotations),
                "mergeAnnotations": true,
            });
            if let Err(err) = self
                .post_rpc_creds(
                    &creds,
                    "UpdateConversationAnnotations",
                    &payload,
                    RPC_TIMEOUT,
                )
                .await
            {
                warn!("antigravity UpdateConversationAnnotations fallback local only: {err}");
            }
        }
        Ok(())
    }

    async fn fork_session(
        &self,
        session_id: &str,
        title: Option<&str>,
    ) -> Result<String, AgentError> {
        let session_id = validate_non_empty(session_id, "session_id")?;
        let creds = self.resolve_credentials().await?;
        let resp = self
            .post_rpc_creds(
                &creds,
                "ForkConversation",
                &json!({ "sourceCascadeId": session_id }),
                SEND_MESSAGE_TIMEOUT,
            )
            .await?;

        let new_id = resp
            .get("newCascadeId")
            .or_else(|| resp.get("new_cascade_id"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| {
                AgentError::ProviderFailure("ForkConversation did not return newCascadeId".into())
            })?
            .to_string();

        if let Some(clean_title) = title.map(str::trim).filter(|s| !s.is_empty()) {
            let _ = self
                .update_annotations(&new_id, Some(clean_title), None, None)
                .await;
        }
        Ok(new_id)
    }

    async fn get_quota(&self) -> Result<QuotaResponse, AgentError> {
        let Ok(creds) = self.resolve_credentials().await else {
            return Ok(QuotaResponse::default());
        };
        let Ok(data) = self
            .post_rpc_creds(&creds, "GetUserStatus", &json!({}), RPC_TIMEOUT)
            .await
        else {
            return Ok(QuotaResponse::default());
        };
        Ok(parse_antigravity_quota(&data))
    }
}

fn parse_antigravity_quota(data: &Value) -> QuotaResponse {
    let user = data.get("userStatus").unwrap_or(&Value::Null);
    let plan_name = user
        .get("planStatus")
        .and_then(|p| p.get("planInfo"))
        .and_then(|i| i.get("planName"))
        .and_then(Value::as_str)
        .unwrap_or("Pro")
        .to_string();
    let configs = user
        .get("cascadeModelConfigData")
        .and_then(|c| c.get("clientModelConfigs"))
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);

    let families = [
        ("helium", "gemini-helium", "Helium", "Predilecto", true),
        (
            "hydrogen",
            "gemini-4-hydrogen",
            "Hydrogen 4",
            "Velocidad",
            false,
        ),
        ("neon", "gemini-4-neon", "Neon 4", "Razonamiento", false),
        (
            "carbon",
            "gemini-4-carbon",
            "Carbon 4",
            "Largo plazo",
            false,
        ),
        ("argon", "gemini-4-argon", "Argon 4", "Quirurgico", false),
        (
            "sonnet",
            "claude-sonnet-5-5",
            "Claude Sonnet",
            "UI & Craft",
            false,
        ),
        (
            "opus",
            "claude-opus-5-5",
            "Claude Opus",
            "Arquitectura",
            false,
        ),
        ("flash", "gemini-3.8-flash", "Flash 3.8", "Velocidad", false),
    ];

    let mut percents: HashMap<&str, u8> = HashMap::new();
    let mut resets: HashMap<&str, String> = HashMap::new();
    for cfg in configs {
        let lbl = cfg
            .get("label")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_ascii_lowercase();
        let mid = cfg
            .get("modelId")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_ascii_lowercase();
        if lbl.contains("gpt-oss") || mid.contains("gpt-oss") || mid.contains("disabled") {
            continue;
        }
        let key = if lbl.contains("helium") || mid.contains("helium") {
            Some("helium")
        } else if lbl.contains("hydrogen") || mid.contains("hydrogen") {
            Some("hydrogen")
        } else if lbl.contains("neon") || mid.contains("neon") {
            Some("neon")
        } else if lbl.contains("carbon") || mid.contains("carbon") {
            Some("carbon")
        } else if lbl.contains("argon") || mid.contains("argon") {
            Some("argon")
        } else if lbl.contains("opus") || mid.contains("opus") {
            Some("opus")
        } else if lbl.contains("sonnet")
            || mid.contains("sonnet")
            || lbl.contains("claude")
            || mid.contains("claude")
        {
            Some("sonnet")
        } else if lbl.contains("flash") || mid.contains("flash") {
            Some("flash")
        } else {
            None
        };
        if let Some(fam_key) = key
            && let Some(q) = cfg.get("quotaInfo")
            && let Some(frac) = q.get("remainingFraction").and_then(Value::as_f64)
        {
            let pct = (frac.clamp(0.0, 1.0) * 100.0).round() as u8;
            percents.insert(fam_key, pct);
            if let Some(reset_str) = q.get("resetTime").and_then(Value::as_str) {
                resets.insert(fam_key, format_reset_short(reset_str));
            }
        }
    }

    let models = families
        .iter()
        .map(|&(fam, id, name, badge, pref)| QuotaModelItem {
            id: id.to_string(),
            name: name.to_string(),
            badge: badge.to_string(),
            remaining_percent: percents.get(fam).copied().unwrap_or(100),
            reset_in_human: resets.get(fam).cloned(),
            is_preferred: pref,
        })
        .collect();

    QuotaResponse {
        available: !configs.is_empty(),
        plan_name,
        models,
    }
}

fn format_reset_short(raw: &str) -> String {
    let Ok(dt) = chrono::DateTime::parse_from_rfc3339(raw) else {
        return String::new();
    };
    let secs = (dt.with_timezone(&Utc) - Utc::now()).num_seconds().max(0);
    let mins = secs / 60;
    if mins < 60 {
        format!("{mins}m")
    } else if mins < 24 * 60 {
        format!("{}h {}m", mins / 60, mins % 60)
    } else {
        format!("{}d", mins / (24 * 60))
    }
}

fn extract_subagent_info(summary: &Value) -> (bool, Option<String>, Option<String>) {
    let meta = summary.get("trajectoryMetadata").and_then(Value::as_object);
    let parent_id = meta
        .and_then(|m| m.get("parentConversationId"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .or_else(|| {
            summary
                .get("parentCascadeId")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
        });
    let subagent_spec = meta
        .and_then(|m| m.get("subagentSpec"))
        .and_then(Value::as_object);
    let role = subagent_spec
        .and_then(|spec| spec.get("role"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let nesting_depth = meta
        .and_then(|m| m.get("nestingDepth"))
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let is_subagent = parent_id.is_some() || subagent_spec.is_some() || nesting_depth > 0;
    (is_subagent, parent_id, role)
}

fn validate_non_empty<'a>(raw: &'a str, label: &str) -> Result<&'a str, AgentError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AgentError::BadRequest(format!("{label} cannot be empty")));
    }
    Ok(trimmed)
}

fn map_transport_error(err: reqwest::Error) -> AgentError {
    if err.is_connect() || err.is_timeout() {
        AgentError::Unavailable(format!("antigravity language server unreachable: {err}"))
    } else {
        AgentError::ProviderFailure(format!("antigravity RPC transport error: {err}"))
    }
}

fn check_rpc_error(method: &str, parsed: &Value) -> Option<AgentError> {
    let obj = parsed.as_object()?;
    let has_error = obj.get("error").is_some_and(is_truthy_rpc_field);
    let has_code = obj.get("code").is_some_and(is_error_code_field);

    if !has_error && !has_code {
        return None;
    }

    let message = obj
        .get("message")
        .and_then(Value::as_str)
        .or_else(|| obj.get("error").and_then(Value::as_str))
        .map(ToString::to_string)
        .unwrap_or_else(|| parsed.to_string());

    let code_is_not_found = obj
        .get("code")
        .and_then(Value::as_str)
        .is_some_and(|c| c.eq_ignore_ascii_case("not_found"));

    if code_is_not_found {
        Some(AgentError::SessionNotFound(message))
    } else {
        Some(AgentError::ProviderFailure(format!(
            "antigravity RPC {method} error: {message}"
        )))
    }
}

fn is_truthy_rpc_field(val: &Value) -> bool {
    match val {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_u64() != Some(0),
        Value::String(s) => !s.trim().is_empty(),
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => !o.is_empty(),
    }
}

fn is_error_code_field(val: &Value) -> bool {
    match val {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_u64() != Some(0),
        Value::String(s) => {
            let trimmed = s.trim();
            !trimmed.is_empty() && !trimmed.eq_ignore_ascii_case("ok") && trimmed != "0"
        }
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => !o.is_empty(),
    }
}

fn parse_cascade_status(raw: Option<&str>) -> SessionStatus {
    let upper = raw.unwrap_or_default().to_ascii_uppercase();
    if upper.contains("RUNNING") {
        SessionStatus::Running
    } else if upper.contains("ERROR") || upper.contains("FAIL") {
        SessionStatus::Error
    } else {
        SessionStatus::Idle
    }
}

fn extract_workspace_path(summary: &Value) -> PathBuf {
    let Some(first_ws) = summary
        .get("workspaces")
        .and_then(Value::as_array)
        .and_then(|arr| arr.first())
    else {
        return PathBuf::new();
    };

    let Some(raw_uri) = first_ws
        .get("workspaceFolderAbsoluteUri")
        .or_else(|| first_ws.get("workspaceUri"))
        .and_then(Value::as_str)
    else {
        return PathBuf::new();
    };

    let stripped = raw_uri
        .trim()
        .strip_prefix("file://")
        .unwrap_or(raw_uri.trim());
    PathBuf::from(stripped)
}

fn extract_step_index(step: &Value, fallback: u64) -> u64 {
    let meta = step.get("metadata");
    let src_info = meta.and_then(|m| m.get("sourceTrajectoryStepInfo"));
    src_info
        .and_then(|s| s.get("stepIndex"))
        .or_else(|| meta.and_then(|m| m.get("stepIndex")))
        .and_then(Value::as_u64)
        .unwrap_or(fallback)
}

fn extract_trajectory_id<'a>(step: &'a Value, summary_traj_id: Option<&'a str>) -> &'a str {
    let meta = step.get("metadata");
    let src_info = meta.and_then(|m| m.get("sourceTrajectoryStepInfo"));
    src_info
        .and_then(|s| s.get("trajectoryId"))
        .or_else(|| meta.and_then(|m| m.get("trajectoryId")))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| summary_traj_id.map(str::trim).filter(|s| !s.is_empty()))
        .unwrap_or("")
}

fn normalize_waiting_step(
    step: &Value,
    step_idx: u64,
    summary_traj_id: Option<&str>,
) -> Option<(PendingInteraction, CachedInteraction)> {
    let status = step.get("status").and_then(Value::as_str).unwrap_or("");
    let req = step.get("requestedInteraction").and_then(Value::as_object);
    let has_req = req.is_some_and(|obj| !obj.is_empty());

    if status != "CORTEX_STEP_STATUS_WAITING" && !has_req {
        return None;
    }

    let traj_id = extract_trajectory_id(step, summary_traj_id);
    let id = if traj_id.is_empty() {
        step_idx.to_string()
    } else {
        format!("{traj_id}:{step_idx}")
    };

    let step_type = step.get("type").and_then(Value::as_str).unwrap_or("");
    let rc = step
        .get("runCommand")
        .or_else(|| req.and_then(|r| r.get("runCommand")))
        .and_then(Value::as_object);
    let perm = req
        .and_then(|r| r.get("permission"))
        .or_else(|| step.get("permission"))
        .and_then(Value::as_object);
    let ask = req
        .and_then(|r| r.get("askQuestion"))
        .or_else(|| step.get("askQuestion"))
        .and_then(Value::as_object);

    if rc.is_some() || step_type.contains("RUN_COMMAND") {
        let cmd = rc
            .and_then(|obj| {
                obj.get("proposedCommandLine")
                    .or_else(|| obj.get("commandLine"))
                    .or_else(|| obj.get("command"))
            })
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        let cwd = rc
            .and_then(|obj| obj.get("cwd"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let title = step
            .get("summary")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Command approval required")
            .to_string();
        let risk = classify_interaction_risk("run_command", cmd.as_deref(), cwd);

        return Some((
            PendingInteraction {
                id,
                kind: "run_command".to_string(),
                title,
                command: cmd.clone(),
                file_path: None,
                preview: cmd.clone(),
                risk_level: risk.to_string(),
                questions: Vec::new(),
                approval_nonce: None,
                approval_expires_at: None,
                action_sha256: None,
            },
            CachedInteraction {
                kind: "run_command".to_string(),
                command: cmd,
                questions: Vec::new(),
            },
        ));
    }

    if let Some(perm_obj) = perm {
        let target = perm_obj
            .get("absolutePathUri")
            .or_else(|| perm_obj.get("resource"))
            .or_else(|| perm_obj.get("path"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let title = perm_obj
            .get("blockReason")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Permission requested")
            .to_string();
        let risk = classify_interaction_risk("permission", None, target);

        return Some((
            PendingInteraction {
                id,
                kind: "permission".to_string(),
                title,
                command: (!target.is_empty()).then(|| target.to_string()),
                file_path: (!target.is_empty()).then(|| target.to_string()),
                preview: None,
                risk_level: risk.to_string(),
                questions: Vec::new(),
                approval_nonce: None,
                approval_expires_at: None,
                action_sha256: None,
            },
            CachedInteraction {
                kind: "permission".to_string(),
                command: None,
                questions: Vec::new(),
            },
        ));
    }

    if ask.is_some() || step_type.contains("ASK_QUESTION") {
        let questions = ask.map(extract_ask_questions).unwrap_or_default();
        let title = questions
            .first()
            .map(|q| q.question.clone())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Agent question".to_string());
        let public_questions = questions
            .iter()
            .map(|q| InteractionQuestion {
                question: q.question.clone(),
                options: q
                    .option_items
                    .iter()
                    .map(|(_, text)| text.clone())
                    .collect(),
                is_multi_select: q.is_multi_select,
            })
            .collect();

        return Some((
            PendingInteraction {
                id,
                kind: "ask_question".to_string(),
                title,
                command: None,
                file_path: None,
                preview: None,
                risk_level: "normal".to_string(),
                questions: public_questions,
                approval_nonce: None,
                approval_expires_at: None,
                action_sha256: None,
            },
            CachedInteraction {
                kind: "ask_question".to_string(),
                command: None,
                questions,
            },
        ));
    }

    if let Some(req_obj) = req {
        if req_obj.contains_key("deploy") {
            let title = req_obj
                .get("deploy")
                .and_then(|d| d.get("title").or_else(|| d.get("description")))
                .and_then(Value::as_str)
                .unwrap_or("Confirm deploy")
                .to_string();
            return Some((
                PendingInteraction {
                    id,
                    kind: "deploy".to_string(),
                    title,
                    command: None,
                    file_path: None,
                    preview: None,
                    risk_level: "high".to_string(),
                    questions: Vec::new(),
                    approval_nonce: None,
                    approval_expires_at: None,
                    action_sha256: None,
                },
                CachedInteraction {
                    kind: "deploy".to_string(),
                    command: None,
                    questions: Vec::new(),
                },
            ));
        }

        for &(kind, key) in CONFIRM_FIELD_MAP {
            if let Some(spec) = req_obj.get(key) {
                let target = spec.get("url").and_then(Value::as_str).unwrap_or("");
                let title = spec
                    .get("url")
                    .or_else(|| spec.get("title"))
                    .or_else(|| spec.get("description"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("Confirm action")
                    .to_string();
                let risk = classify_interaction_risk(kind, None, target);
                return Some((
                    PendingInteraction {
                        id,
                        kind: kind.to_string(),
                        title,
                        command: None,
                        file_path: None,
                        preview: None,
                        risk_level: risk.to_string(),
                        questions: Vec::new(),
                        approval_nonce: None,
                        approval_expires_at: None,
                        action_sha256: None,
                    },
                    CachedInteraction {
                        kind: kind.to_string(),
                        command: None,
                        questions: Vec::new(),
                    },
                ));
            }
        }
    }

    Some((
        PendingInteraction {
            id,
            kind: "confirm".to_string(),
            title: step
                .get("summary")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("Confirmation required")
                .to_string(),
            command: None,
            file_path: None,
            preview: None,
            risk_level: "normal".to_string(),
            questions: Vec::new(),
            approval_nonce: None,
            approval_expires_at: None,
            action_sha256: None,
        },
        CachedInteraction {
            kind: "confirm".to_string(),
            command: None,
            questions: Vec::new(),
        },
    ))
}

fn extract_ask_questions(ask_obj: &Map<String, Value>) -> Vec<CachedQuestion> {
    let Some(items) = ask_obj.get("questions").and_then(Value::as_array) else {
        return Vec::new();
    };

    items
        .iter()
        .filter_map(Value::as_object)
        .map(|q| {
            let question = q
                .get("question")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let option_items = q
                .get("options")
                .and_then(Value::as_array)
                .map(|opts| {
                    opts.iter()
                        .enumerate()
                        .map(|(idx, opt)| {
                            if let Some(obj) = opt.as_object() {
                                let id = obj
                                    .get("id")
                                    .and_then(Value::as_str)
                                    .map(ToString::to_string)
                                    .unwrap_or_else(|| (idx + 1).to_string());
                                let text = obj
                                    .get("text")
                                    .or_else(|| obj.get("label"))
                                    .and_then(Value::as_str)
                                    .unwrap_or("")
                                    .to_string();
                                (id, text)
                            } else {
                                (
                                    (idx + 1).to_string(),
                                    opt.as_str().unwrap_or("").to_string(),
                                )
                            }
                        })
                        .collect()
                })
                .unwrap_or_default();
            let is_multi_select = q
                .get("isMultiSelect")
                .or_else(|| q.get("is_multi_select"))
                .and_then(Value::as_bool)
                .unwrap_or(false);
            CachedQuestion {
                question,
                option_items,
                is_multi_select,
            }
        })
        .collect()
}

fn classify_interaction_risk(kind: &str, command: Option<&str>, target: &str) -> &'static str {
    if matches!(kind, "run_extension_code" | "execute_browser_javascript") {
        return "high";
    }

    let haystack = format!("{}\n{}", command.unwrap_or(""), target).to_ascii_lowercase();
    const HIGH_RISK_TOKENS: &[&str] = &[
        "rm -rf",
        "rm -fr",
        "sudo ",
        "mkfs",
        "dd if=",
        "chmod 777",
        "git push --force",
        "git push -f",
        "git reset --hard",
        "drop table",
        "drop database",
        "truncate table",
        "| sh",
        "| bash",
        "> /dev/",
    ];

    if HIGH_RISK_TOKENS.iter().any(|tok| haystack.contains(tok)) {
        "high"
    } else {
        "normal"
    }
}

fn parse_transcript_step(
    session_id: &str,
    fallback_idx: u64,
    step: &Value,
) -> Option<TranscriptMessage> {
    let step_type = step.get("type").and_then(Value::as_str)?;
    let step_idx = extract_step_index(step, fallback_idx);
    let timestamp = step
        .get("metadata")
        .and_then(|m| m.get("createdAt"))
        .or_else(|| step.get("createdAt"))
        .or_else(|| step.get("timestamp"))
        .and_then(Value::as_str)
        .map(ToString::to_string)
        .unwrap_or_else(|| Utc::now().to_rfc3339());
    let id = format!("{session_id}:step-{step_idx}");

    match step_type {
        "CORTEX_STEP_TYPE_USER_INPUT" => {
            let user_input = step.get("userInput")?;
            let content = user_input
                .get("userResponse")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .or_else(|| {
                    user_input
                        .get("items")
                        .and_then(Value::as_array)
                        .and_then(|items| items.first())
                        .and_then(|item| item.get("text"))
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                })?;

            Some(TranscriptMessage {
                id,
                role: "user".to_string(),
                content: content.to_string(),
                timestamp,
                step_type: Some("USER_INPUT".to_string()),
                question_data: None,
                image_url: None,
            })
        }
        "CORTEX_STEP_TYPE_PLANNER_RESPONSE" => {
            let planner = step.get("plannerResponse")?;
            let content = planner
                .get("modifiedResponse")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .or_else(|| {
                    planner
                        .get("response")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                })?;

            Some(TranscriptMessage {
                id,
                role: "assistant".to_string(),
                content: content.to_string(),
                timestamp,
                step_type: Some("PLANNER_RESPONSE".to_string()),
                question_data: None,
                image_url: None,
            })
        }
        _ => None,
    }
}

fn interaction_cache_key(session_id: &str, interaction_id: &str) -> String {
    format!("{session_id}::{interaction_id}")
}

fn parse_interaction_id(raw: &str, session_id: &str) -> Result<(String, u64), AgentError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AgentError::BadRequest(
            "interaction_id cannot be empty".to_string(),
        ));
    }

    if let Some((traj_part, step_part)) = trimmed.rsplit_once(':') {
        let step_index = step_part.trim().parse::<u64>().map_err(|_| {
            AgentError::BadRequest(format!("invalid interaction_id step index: {raw}"))
        })?;
        let traj_id = match traj_part.trim() {
            "" => session_id.to_string(),
            non_empty => non_empty.to_string(),
        };
        return Ok((traj_id, step_index));
    }

    let step_index = trimmed
        .parse::<u64>()
        .map_err(|_| AgentError::BadRequest(format!("invalid interaction_id: {raw}")))?;
    Ok((session_id.to_string(), step_index))
}

fn build_interaction_payload(
    traj_id: &str,
    step_index: u64,
    cached: Option<&CachedInteraction>,
    approved: bool,
    deny_reason: Option<&str>,
    explicit_responses: Option<&[Value]>,
) -> Value {
    let mut interaction = Map::new();
    interaction.insert("trajectoryId".to_string(), json!(traj_id));
    interaction.insert("stepIndex".to_string(), json!(step_index));

    let kind = cached.map_or("run_command", |c| c.kind.as_str());
    match kind {
        "permission" => {
            let mut perm = json!({
                "allow": approved,
                "scope": "PERMISSION_SCOPE_ONCE",
            });
            if !approved && let Some(reason) = deny_reason.map(str::trim).filter(|s| !s.is_empty())
            {
                perm["userDenyInstruction"] = json!(reason);
            }
            interaction.insert("permission".to_string(), perm);
        }
        "ask_question" => {
            let ask_payload = if !approved {
                json!({ "responses": [], "cancelled": true })
            } else {
                build_ask_question_payload(
                    cached.map(|c| c.questions.as_slice()).unwrap_or(&[]),
                    deny_reason,
                    explicit_responses,
                )
            };
            interaction.insert("askQuestion".to_string(), ask_payload);
        }
        "deploy" => {
            interaction.insert("deploy".to_string(), json!({ "cancel": !approved }));
        }
        other => {
            let field = CONFIRM_FIELD_MAP
                .iter()
                .find(|&&(k, _)| k == other)
                .map_or("runCommand", |&(_, v)| v);
            let mut body = json!({ "confirm": approved });
            if field == "runCommand"
                && let Some(cmd) = cached
                    .and_then(|c| c.command.as_deref())
                    .filter(|s| !s.is_empty())
            {
                body["proposedCommandLine"] = json!(cmd);
                body["submittedCommandLine"] = json!(cmd);
            }
            interaction.insert(field.to_string(), body);
        }
    }

    Value::Object(interaction)
}

fn model_tier_to_placeholder(tier: &str) -> &'static str {
    let normalized = tier.trim().to_ascii_lowercase();
    let (base, effort) = normalized
        .split_once('@')
        .map_or((normalized.as_str(), None), |(m, e)| (m, Some(e)));
    match base {
        "helium" => match effort {
            Some("low") => "MODEL_PLACEHOLDER_M558",
            Some("medium") => "MODEL_PLACEHOLDER_M557",
            Some("xhigh") => "MODEL_PLACEHOLDER_M559",
            _ => "MODEL_PLACEHOLDER_M556",
        },
        "neon" | "pro" => match effort {
            Some("low") => "MODEL_PLACEHOLDER_M534",
            Some("medium") => "MODEL_PLACEHOLDER_M533",
            Some("xhigh") => "MODEL_PLACEHOLDER_M535",
            _ => "MODEL_PLACEHOLDER_M532",
        },
        "carbon" => match effort {
            Some("low") => "MODEL_PLACEHOLDER_M438",
            Some("medium") => "MODEL_PLACEHOLDER_M437",
            _ => "MODEL_PLACEHOLDER_M427",
        },
        "hydrogen" => match effort {
            Some("low") => "MODEL_PLACEHOLDER_M527",
            Some("medium") => "MODEL_PLACEHOLDER_M526",
            Some("xhigh") => "MODEL_PLACEHOLDER_M528",
            _ => "MODEL_PLACEHOLDER_M525",
        },
        "orchestrator" | "orchestrator:neon" => "MODEL_PLACEHOLDER_M537",
        "orchestrator:carbon" => "MODEL_PLACEHOLDER_M667",
        "orchestrator:opus" => match effort {
            Some("low") => "MODEL_PLACEHOLDER_M400",
            Some("high") | Some("xhigh") => "MODEL_PLACEHOLDER_M402",
            _ => "MODEL_PLACEHOLDER_M401",
        },
        "argon" => "MODEL_PLACEHOLDER_M418",
        "sonnet" => match effort {
            Some("low") => "MODEL_PLACEHOLDER_M403",
            Some("high") | Some("xhigh") => "MODEL_PLACEHOLDER_M405",
            _ => "MODEL_PLACEHOLDER_M404",
        },
        "opus" => match effort {
            Some("low") => "MODEL_PLACEHOLDER_M400",
            Some("high") | Some("xhigh") => "MODEL_PLACEHOLDER_M402",
            _ => "MODEL_PLACEHOLDER_M401",
        },
        "flash" => "MODEL_PLACEHOLDER_M318",
        "flash_lite" => "MODEL_PLACEHOLDER_M527",
        _ => "MODEL_PLACEHOLDER_M525",
    }
}

fn build_ask_question_payload(
    questions: &[CachedQuestion],
    answer_text: Option<&str>,
    explicit_responses: Option<&[Value]>,
) -> Value {
    if let Some(resps) = explicit_responses.filter(|r| !r.is_empty()) {
        let mapped: Vec<Value> = resps
            .iter()
            .enumerate()
            .map(|(idx, r)| {
                let cached_q = questions.get(idx);
                let mut entry = Map::new();
                let q_text = r
                    .get("question")
                    .and_then(Value::as_str)
                    .or_else(|| cached_q.map(|q| q.question.as_str()))
                    .unwrap_or("");
                entry.insert("question".to_string(), json!(q_text));

                if let Some(cq) = cached_q
                    && !cq.option_items.is_empty()
                {
                    let opts: Vec<Value> = cq
                        .option_items
                        .iter()
                        .map(|(id, text)| json!({ "id": id, "text": text }))
                        .collect();
                    entry.insert("options".to_string(), Value::Array(opts));
                }

                if let Some(selected_arr) = r.get("selected_options").and_then(Value::as_array) {
                    let selected_ids: Vec<String> = selected_arr
                        .iter()
                        .filter_map(Value::as_str)
                        .filter_map(|sel| {
                            cached_q.and_then(|cq| {
                                cq.option_items
                                    .iter()
                                    .find(|(_, text)| text.eq_ignore_ascii_case(sel))
                                    .map(|(id, _)| id.clone())
                            })
                        })
                        .collect();
                    if !selected_ids.is_empty() {
                        entry.insert("selectedOptionIds".to_string(), json!(selected_ids));
                    } else if let Some(first) = selected_arr.first().and_then(Value::as_str) {
                        entry.insert("writeInResponse".to_string(), json!(first));
                    }
                } else if let Some(write_in) = r
                    .get("write_in")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    entry.insert("writeInResponse".to_string(), json!(write_in));
                }
                Value::Object(entry)
            })
            .collect();
        return json!({ "responses": mapped });
    }

    let answer = answer_text.map(str::trim).unwrap_or("");
    let responses: Vec<Value> = questions
        .iter()
        .map(|q| {
            let mut entry = Map::new();
            entry.insert("question".to_string(), json!(q.question));
            if !q.option_items.is_empty() {
                let opts: Vec<Value> = q
                    .option_items
                    .iter()
                    .map(|(id, text)| json!({ "id": id, "text": text }))
                    .collect();
                entry.insert("options".to_string(), Value::Array(opts));
            }
            if !answer.is_empty() {
                if let Some((matched_id, _)) = q
                    .option_items
                    .iter()
                    .find(|(_, text)| text.eq_ignore_ascii_case(answer))
                {
                    entry.insert("selectedOptionIds".to_string(), json!([matched_id]));
                } else {
                    entry.insert("writeInResponse".to_string(), json!(answer));
                }
            }
            Value::Object(entry)
        })
        .collect();
    json!({ "responses": responses })
}

#[cfg(test)]
mod model_placeholder_tests {
    use super::model_tier_to_placeholder;

    #[test]
    fn maps_exact_model_effort_and_orchestrator_placeholders() {
        assert_eq!(model_tier_to_placeholder("helium"), "MODEL_PLACEHOLDER_M556");
        assert_eq!(model_tier_to_placeholder("helium@low"), "MODEL_PLACEHOLDER_M558");
        assert_eq!(model_tier_to_placeholder("helium@medium"), "MODEL_PLACEHOLDER_M557");
        assert_eq!(model_tier_to_placeholder("helium@high"), "MODEL_PLACEHOLDER_M556");
        assert_eq!(model_tier_to_placeholder("helium@xhigh"), "MODEL_PLACEHOLDER_M559");

        assert_eq!(model_tier_to_placeholder("neon@low"), "MODEL_PLACEHOLDER_M534");
        assert_eq!(model_tier_to_placeholder("neon@medium"), "MODEL_PLACEHOLDER_M533");
        assert_eq!(model_tier_to_placeholder("neon@high"), "MODEL_PLACEHOLDER_M532");
        assert_eq!(model_tier_to_placeholder("neon@xhigh"), "MODEL_PLACEHOLDER_M535");

        assert_eq!(model_tier_to_placeholder("carbon@low"), "MODEL_PLACEHOLDER_M438");
        assert_eq!(model_tier_to_placeholder("carbon@medium"), "MODEL_PLACEHOLDER_M437");
        assert_eq!(model_tier_to_placeholder("carbon@high"), "MODEL_PLACEHOLDER_M427");

        assert_eq!(model_tier_to_placeholder("orchestrator"), "MODEL_PLACEHOLDER_M537");
        assert_eq!(model_tier_to_placeholder("orchestrator:neon@low"), "MODEL_PLACEHOLDER_M537");
        assert_eq!(model_tier_to_placeholder("orchestrator:carbon@high"), "MODEL_PLACEHOLDER_M667");
        assert_eq!(model_tier_to_placeholder("orchestrator:opus@low"), "MODEL_PLACEHOLDER_M400");
        assert_eq!(model_tier_to_placeholder("orchestrator:opus@medium"), "MODEL_PLACEHOLDER_M401");
        assert_eq!(model_tier_to_placeholder("orchestrator:opus@high"), "MODEL_PLACEHOLDER_M402");
    }
}
