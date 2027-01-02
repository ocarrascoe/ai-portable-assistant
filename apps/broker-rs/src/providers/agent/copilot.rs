use std::collections::HashMap;
use std::path::PathBuf;
use std::time::Duration;

use async_trait::async_trait;
use chrono::Utc;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use tokio::sync::RwLock;
use uuid::Uuid;

use crate::config::BrokerConfig;
use crate::providers::agent::{
    AgentError, AgentProvider, AgentSession, CreateSessionRequest, PendingInteraction,
    RespondInteractionRequest, RespondInteractionResponse, SendMessageResponse, SessionStatus,
    TranscriptMessage, parse_status,
};
use crate::security::resolve_safe_workspace;

const BRIDGE_SECRET_HEADER: &str = "X-Bridge-Secret";
const HEALTH_TIMEOUT: Duration = Duration::from_secs(2);
const PROMPT_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Debug, Clone)]
struct StoredSession {
    session: AgentSession,
    transcript: Vec<TranscriptMessage>,
}

#[derive(Debug, Deserialize)]
struct BridgeHealthResponse {
    #[serde(default)]
    ok: bool,
}

#[derive(Debug, Deserialize)]
struct BridgeSessionsResponse {
    #[serde(default)]
    sessions: Vec<BridgeSessionItem>,
}

#[derive(Debug, Deserialize)]
struct BridgeSessionItem {
    id: String,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    workspace: Option<std::path::PathBuf>,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    pending_interactions: Vec<PendingInteraction>,
    #[serde(default)]
    updated_at: Option<String>,
}

#[derive(Debug, Serialize)]
struct BridgePromptRequest<'a> {
    session_id: &'a str,
    workspace: &'a std::path::Path,
    prompt: &'a str,
}

#[derive(Debug, Deserialize)]
struct BridgePromptResponse {
    #[serde(default)]
    status: String,
    #[serde(default)]
    reply: String,
    #[serde(default)]
    pending_interactions: Vec<PendingInteraction>,
}

#[derive(Debug, Serialize)]
struct BridgeRespondRequest<'a> {
    session_id: &'a str,
    interaction_id: &'a str,
    approved: bool,
    deny_reason: Option<&'a str>,
}

#[derive(Debug, Serialize)]
struct BridgeStopRequest<'a> {
    session_id: &'a str,
}

#[derive(Debug, Deserialize)]
struct BridgeRespondResponse {
    #[serde(default)]
    ok: bool,
    #[serde(default)]
    status: String,
    #[serde(default)]
    reply: String,
}

pub struct GitHubCopilotProvider {
    bridge_url: String,
    bridge_secret: String,
    allowed_workspaces: Vec<PathBuf>,
    client: Client,
    sessions: RwLock<HashMap<String, StoredSession>>,
}

impl GitHubCopilotProvider {
    /// Construct a provider bound to the configured local VS Code Copilot bridge.
    #[must_use]
    pub fn from_config(config: &BrokerConfig) -> Self {
        Self::with_allowed_workspaces(
            &config.copilot_bridge_url,
            &config.copilot_bridge_secret,
            config.allowed_workspaces.clone(),
        )
    }

    /// Construct a provider with explicit loopback bridge URL and secret.
    #[must_use]
    pub fn new(bridge_url: &str, bridge_secret: &str) -> Self {
        Self::with_allowed_workspaces(bridge_url, bridge_secret, Vec::new())
    }

    /// Construct a provider with explicit loopback bridge URL, secret, and allowed workspaces.
    #[must_use]
    pub fn with_allowed_workspaces(
        bridge_url: &str,
        bridge_secret: &str,
        allowed_workspaces: Vec<PathBuf>,
    ) -> Self {
        let client = Client::builder()
            .connect_timeout(HEALTH_TIMEOUT)
            .build()
            .unwrap_or_else(|_| Client::new());

        Self {
            bridge_url: bridge_url.trim().trim_end_matches('/').to_string(),
            bridge_secret: bridge_secret.to_string(),
            allowed_workspaces,
            client,
            sessions: RwLock::new(HashMap::new()),
        }
    }

    fn endpoint(&self, path: &str) -> Result<String, AgentError> {
        if self.bridge_url.is_empty() {
            return Err(AgentError::Unavailable(
                "copilot_bridge_url is not configured".to_string(),
            ));
        }
        Ok(format!("{}{}", self.bridge_url, path))
    }

    fn map_transport_err(err: reqwest::Error) -> AgentError {
        if err.is_connect() || err.is_timeout() {
            AgentError::Unavailable(format!("copilot bridge unreachable: {err}"))
        } else {
            AgentError::ProviderFailure(format!("copilot bridge transport error: {err}"))
        }
    }

    async fn check_response_status(
        resp: reqwest::Response,
    ) -> Result<reqwest::Response, AgentError> {
        let status = resp.status();
        if status.is_success() {
            return Ok(resp);
        }
        let body = resp.text().await.unwrap_or_default();
        if status.as_u16() == 502 || status.as_u16() == 503 || status.as_u16() == 504 {
            Err(AgentError::Unavailable(format!(
                "bridge returned HTTP {status}: {body}"
            )))
        } else {
            Err(AgentError::ProviderFailure(format!(
                "bridge returned HTTP {status}: {body}"
            )))
        }
    }
}

#[async_trait]
impl AgentProvider for GitHubCopilotProvider {
    fn provider_id(&self) -> &'static str {
        "copilot"
    }

    async fn health_check(&self) -> Result<bool, AgentError> {
        let Ok(url) = self.endpoint("/bridge/health") else {
            return Ok(false);
        };
        let resp = match self
            .client
            .get(url)
            .header(BRIDGE_SECRET_HEADER, &self.bridge_secret)
            .timeout(HEALTH_TIMEOUT)
            .send()
            .await
        {
            Ok(resp) => resp,
            Err(_) => return Ok(false),
        };
        if !resp.status().is_success() {
            return Ok(false);
        }
        let parsed = resp.json::<BridgeHealthResponse>().await;
        Ok(parsed.map(|body| body.ok).unwrap_or(false))
    }

    async fn list_sessions(&self) -> Result<Vec<AgentSession>, AgentError> {
        if let Ok(url) = self.endpoint("/bridge/sessions")
            && let Ok(resp) = self
                .client
                .get(url)
                .header(BRIDGE_SECRET_HEADER, &self.bridge_secret)
                .timeout(HEALTH_TIMEOUT)
                .send()
                .await
            && resp.status().is_success()
            && let Ok(body) = resp.json::<BridgeSessionsResponse>().await
        {
            let mut guard = self.sessions.write().await;
            for item in body.sessions {
                let raw_workspace = item.workspace.unwrap_or_default();
                let workspace = if !self.allowed_workspaces.is_empty() {
                    match resolve_safe_workspace(&self.allowed_workspaces, &raw_workspace) {
                        Ok(safe_ws) => safe_ws,
                        Err(_) => continue,
                    }
                } else {
                    raw_workspace
                };

                guard.entry(item.id.clone()).or_insert_with(|| {
                    let status = if !item.pending_interactions.is_empty() {
                        SessionStatus::Waiting
                    } else {
                        parse_status(item.status.as_deref().unwrap_or("idle"))
                    };
                    StoredSession {
                        session: AgentSession {
                            id: item.id,
                            title: item.title.unwrap_or_else(|| "Session".to_string()),
                            workspace,
                            status,
                            provider: self.provider_id().to_string(),
                            pending_interactions: item.pending_interactions,
                            updated_at: item.updated_at.unwrap_or_else(|| Utc::now().to_rfc3339()),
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
                        transcript: Vec::new(),
                    }
                });
            }
        }

        let guard = self.sessions.read().await;
        let mut sessions: Vec<AgentSession> = guard
            .values()
            .filter(|item| {
                self.allowed_workspaces.is_empty()
                    || resolve_safe_workspace(&self.allowed_workspaces, &item.session.workspace)
                        .is_ok()
            })
            .map(|item| item.session.clone())
            .collect();
        sessions.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        Ok(sessions)
    }

    async fn create_session(&self, req: CreateSessionRequest) -> Result<AgentSession, AgentError> {
        let session_id = format!("sess-{}", Uuid::new_v4());
        let title = req
            .title
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Session")
            .to_string();

        let session = AgentSession {
            id: session_id.clone(),
            title,
            workspace: req.workspace,
            status: SessionStatus::Idle,
            provider: self.provider_id().to_string(),
            pending_interactions: Vec::new(),
            updated_at: Utc::now().to_rfc3339(),
            is_subagent: false,
            parent_session_id: None,
            step_count: 0,
            model: req.model.clone(),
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
        };

        {
            let mut guard = self.sessions.write().await;
            guard.insert(
                session_id.clone(),
                StoredSession {
                    session: session.clone(),
                    transcript: Vec::new(),
                },
            );
        }

        if let Some(prompt) = req
            .initial_prompt
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            match self.send_message(&session_id, prompt.to_string()).await {
                Ok(res) => return Ok(res.session),
                Err(err) => {
                    let mut guard = self.sessions.write().await;
                    guard.remove(&session_id);
                    return Err(err);
                }
            }
        }

        Ok(session)
    }

    async fn get_transcript(
        &self,
        session_id: &str,
        limit: Option<usize>,
    ) -> Result<Vec<TranscriptMessage>, AgentError> {
        let guard = self.sessions.read().await;
        let stored = guard
            .get(session_id)
            .ok_or_else(|| AgentError::SessionNotFound(session_id.to_string()))?;

        let total = stored.transcript.len();
        let start = limit.map_or(0, |max| total.saturating_sub(max));
        Ok(stored.transcript[start..].to_vec())
    }

    async fn send_message(
        &self,
        session_id: &str,
        content: String,
    ) -> Result<SendMessageResponse, AgentError> {
        let trimmed = content.trim();
        if trimmed.is_empty() {
            return Err(AgentError::BadRequest(
                "message content cannot be empty".to_string(),
            ));
        }

        let workspace = {
            let guard = self.sessions.read().await;
            let stored = guard
                .get(session_id)
                .ok_or_else(|| AgentError::SessionNotFound(session_id.to_string()))?;

            if stored.session.status == SessionStatus::Waiting
                || !stored.session.pending_interactions.is_empty()
            {
                return Err(AgentError::BadRequest(
                    "session has pending interactions awaiting approval".to_string(),
                ));
            }
            stored.session.workspace.clone()
        };

        let url = self.endpoint("/bridge/prompt")?;
        let resp = self
            .client
            .post(url)
            .header(BRIDGE_SECRET_HEADER, &self.bridge_secret)
            .timeout(PROMPT_TIMEOUT)
            .json(&BridgePromptRequest {
                session_id,
                workspace: &workspace,
                prompt: trimmed,
            })
            .send()
            .await
            .map_err(Self::map_transport_err)?;

        let resp = Self::check_response_status(resp).await?;
        let mut bridge_body: BridgePromptResponse = resp.json().await.map_err(|err| {
            AgentError::ProviderFailure(format!("invalid bridge prompt JSON: {err}"))
        })?;

        // Any interaction originating from untrusted tracker data is deterministically
        // elevated to high risk so mobile biometrics + full review are mandatory.
        if trimmed.contains("<untrusted_issue_data") {
            for interaction in &mut bridge_body.pending_interactions {
                interaction.risk_level = "high".to_string();
            }
        }

        // Enforce Pending Approval Gate: any proposed interaction forces Waiting status.
        let next_status = if !bridge_body.pending_interactions.is_empty() {
            SessionStatus::Waiting
        } else {
            parse_status(&bridge_body.status)
        };

        let now = Utc::now().to_rfc3339();
        let mut guard = self.sessions.write().await;
        let stored = guard
            .get_mut(session_id)
            .ok_or_else(|| AgentError::SessionNotFound(session_id.to_string()))?;

        stored.transcript.push(TranscriptMessage {
            id: format!("msg-{}", Uuid::new_v4()),
            role: "user".to_string(),
            content: trimmed.to_string(),
            timestamp: now.clone(),
            step_type: None,
            question_data: None,
            image_url: None,
        });

        let reply_opt = if bridge_body.reply.trim().is_empty() {
            None
        } else {
            stored.transcript.push(TranscriptMessage {
                id: format!("msg-{}", Uuid::new_v4()),
                role: "assistant".to_string(),
                content: bridge_body.reply.clone(),
                timestamp: now.clone(),
                step_type: None,
                question_data: None,
                image_url: None,
            });
            Some(bridge_body.reply)
        };

        stored.session.status = next_status;
        stored.session.pending_interactions = bridge_body.pending_interactions;
        stored.session.updated_at = now;

        Ok(SendMessageResponse {
            session: stored.session.clone(),
            reply: reply_opt,
        })
    }

    async fn stop_session(&self, session_id: &str) -> Result<AgentSession, AgentError> {
        {
            let guard = self.sessions.read().await;
            if !guard.contains_key(session_id) {
                return Err(AgentError::SessionNotFound(session_id.to_string()));
            }
        }

        if let Ok(url) = self.endpoint("/bridge/sessions/stop") {
            match self
                .client
                .post(url)
                .header(BRIDGE_SECRET_HEADER, &self.bridge_secret)
                .timeout(HEALTH_TIMEOUT)
                .json(&BridgeStopRequest { session_id })
                .send()
                .await
            {
                Ok(resp) => {
                    let status = resp.status();
                    if !status.is_success() && status != reqwest::StatusCode::NOT_FOUND {
                        let body = resp.text().await.unwrap_or_default();
                        if status.as_u16() == 401 || status.as_u16() == 403 {
                            return Err(AgentError::ProviderFailure(format!(
                                "bridge rejected stop_session with HTTP {status}: {body}"
                            )));
                        }
                        tracing::warn!(
                            session_id,
                            %status,
                            "bridge /bridge/sessions/stop returned non-success; clearing local state"
                        );
                    }
                }
                Err(err) => {
                    tracing::warn!(
                        session_id,
                        error = %err,
                        "copilot bridge unreachable during stop_session; clearing local state"
                    );
                }
            }
        }

        let mut guard = self.sessions.write().await;
        let stored = guard
            .get_mut(session_id)
            .ok_or_else(|| AgentError::SessionNotFound(session_id.to_string()))?;

        stored.session.status = SessionStatus::Idle;
        stored.session.pending_interactions.clear();
        stored.session.updated_at = Utc::now().to_rfc3339();
        Ok(stored.session.clone())
    }

    async fn respond_interaction(
        &self,
        session_id: &str,
        req: RespondInteractionRequest,
    ) -> Result<RespondInteractionResponse, AgentError> {
        {
            let guard = self.sessions.read().await;
            let stored = guard
                .get(session_id)
                .ok_or_else(|| AgentError::SessionNotFound(session_id.to_string()))?;

            if req.approved && !self.allowed_workspaces.is_empty() {
                resolve_safe_workspace(&self.allowed_workspaces, &stored.session.workspace)
                    .map_err(|err| AgentError::ProviderFailure(err.to_string()))?;
            }

            let exists = stored
                .session
                .pending_interactions
                .iter()
                .any(|item| item.id == req.interaction_id);
            if !exists {
                return Err(AgentError::InteractionNotFound(req.interaction_id));
            }
        }

        let url = self.endpoint("/bridge/interactions/respond")?;
        let resp = self
            .client
            .post(url)
            .header(BRIDGE_SECRET_HEADER, &self.bridge_secret)
            .timeout(PROMPT_TIMEOUT)
            .json(&BridgeRespondRequest {
                session_id,
                interaction_id: &req.interaction_id,
                approved: req.approved,
                deny_reason: req.deny_reason.as_deref(),
            })
            .send()
            .await
            .map_err(Self::map_transport_err)?;

        let resp = Self::check_response_status(resp).await?;
        let bridge_body: BridgeRespondResponse = resp.json().await.map_err(|err| {
            AgentError::ProviderFailure(format!("invalid bridge respond JSON: {err}"))
        })?;

        let now = Utc::now().to_rfc3339();
        let mut guard = self.sessions.write().await;
        let stored = guard
            .get_mut(session_id)
            .ok_or_else(|| AgentError::SessionNotFound(session_id.to_string()))?;

        stored
            .session
            .pending_interactions
            .retain(|item| item.id != req.interaction_id);

        stored.session.status = if !stored.session.pending_interactions.is_empty() {
            SessionStatus::Waiting
        } else if bridge_body.status.trim().is_empty() {
            SessionStatus::Idle
        } else {
            parse_status(&bridge_body.status)
        };
        stored.session.updated_at = now.clone();

        let reply_opt = if bridge_body.reply.trim().is_empty() {
            None
        } else {
            stored.transcript.push(TranscriptMessage {
                id: format!("msg-{}", Uuid::new_v4()),
                role: "assistant".to_string(),
                content: bridge_body.reply.clone(),
                timestamp: now,
                step_type: None,
                question_data: None,
                image_url: None,
            });
            Some(bridge_body.reply)
        };

        Ok(RespondInteractionResponse {
            ok: bridge_body.ok,
            session: stored.session.clone(),
            reply: reply_opt,
        })
    }
}
