#[cfg(unix)]
pub mod agent_host;
#[cfg(unix)]
mod agent_host_transport;
pub mod antigravity;
pub mod antigravity_discovery;
pub mod cli_agent;
pub mod copilot;
pub mod router;

use std::path::PathBuf;

use async_trait::async_trait;
use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::approval_auth::ApprovalProof;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SessionStatus {
    Idle,
    Running,
    Waiting,
    Error,
}

impl SessionStatus {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Running => "running",
            Self::Waiting => "waiting",
            Self::Error => "error",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InteractionQuestion {
    pub question: String,
    #[serde(default)]
    pub options: Vec<String>,
    #[serde(default)]
    pub is_multi_select: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PendingInteraction {
    pub id: String,
    pub kind: String,
    pub title: String,
    #[serde(default)]
    pub command: Option<String>,
    #[serde(default)]
    pub file_path: Option<String>,
    #[serde(default)]
    pub preview: Option<String>,
    pub risk_level: String,
    #[serde(default)]
    pub questions: Vec<InteractionQuestion>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approval_nonce: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approval_expires_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action_sha256: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgentSession {
    pub id: String,
    pub title: String,
    pub workspace: PathBuf,
    pub status: SessionStatus,
    pub provider: String,
    #[serde(default)]
    pub pending_interactions: Vec<PendingInteraction>,
    #[serde(default)]
    pub updated_at: String,
    #[serde(default)]
    pub is_subagent: bool,
    #[serde(default)]
    pub parent_session_id: Option<String>,
    #[serde(default)]
    pub step_count: u64,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub preview: Option<String>,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub archived: bool,
    #[serde(default)]
    pub read_only: bool,
    #[serde(default)]
    pub automation_name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct QuotaModelItem {
    pub id: String,
    pub name: String,
    pub badge: String,
    pub remaining_percent: u8,
    #[serde(default)]
    pub reset_in_human: Option<String>,
    #[serde(default)]
    pub is_preferred: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct QuotaResponse {
    #[serde(default)]
    pub available: bool,
    #[serde(default)]
    pub plan_name: String,
    #[serde(default)]
    pub models: Vec<QuotaModelItem>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TranscriptMessage {
    pub id: String,
    pub role: String,
    pub content: String,
    pub timestamp: String,
    #[serde(default)]
    pub step_type: Option<String>,
    #[serde(default)]
    pub question_data: Option<serde_json::Value>,
    #[serde(default)]
    pub image_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateSessionRequest {
    pub workspace: PathBuf,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub initial_prompt: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RespondInteractionRequest {
    pub interaction_id: String,
    pub approved: bool,
    #[serde(default)]
    pub deny_reason: Option<String>,
    #[serde(default)]
    pub responses: Option<Vec<serde_json::Value>>,
    #[serde(default)]
    pub approval_proof: Option<ApprovalProof>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SendMessageResponse {
    #[serde(flatten)]
    pub session: AgentSession,
    #[serde(default)]
    pub reply: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RespondInteractionResponse {
    pub ok: bool,
    #[serde(flatten)]
    pub session: AgentSession,
    #[serde(default)]
    pub reply: Option<String>,
}

#[derive(Debug, Error)]
pub enum AgentError {
    #[error("agent provider unreachable: {0}")]
    Unavailable(String),
    #[error("session not found: {0}")]
    SessionNotFound(String),
    #[error("interaction not found: {0}")]
    InteractionNotFound(String),
    #[error("invalid agent request: {0}")]
    BadRequest(String),
    #[error("confirmation required: {0}")]
    ConfirmationRequired(String),
    #[error("agent provider failure: {0}")]
    ProviderFailure(String),
}

impl IntoResponse for AgentError {
    fn into_response(self) -> Response {
        let (status, error_code) = match &self {
            Self::Unavailable(_) => (StatusCode::SERVICE_UNAVAILABLE, "agent_unavailable"),
            Self::SessionNotFound(_) | Self::InteractionNotFound(_) => {
                (StatusCode::NOT_FOUND, "not_found")
            }
            Self::BadRequest(_) => (StatusCode::BAD_REQUEST, "bad_request"),
            Self::ConfirmationRequired(_) => (StatusCode::CONFLICT, "confirmation_required"),
            Self::ProviderFailure(_) => (StatusCode::BAD_GATEWAY, "provider_error"),
        };

        let body = serde_json::json!({
            "error": error_code,
            "message": self.to_string(),
        });
        (status, Json(body)).into_response()
    }
}

/// Connectivity of one enabled coding agent, exposed via `/v1/capabilities`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgentStatus {
    pub id: String,
    pub connected: bool,
    #[serde(default)]
    pub default: bool,
}

/// Abstract interface for coding agent backends (GitHub Copilot bridge, Antigravity, etc.).
#[async_trait]
pub trait AgentProvider: Send + Sync {
    fn provider_id(&self) -> &'static str;

    async fn health_check(&self) -> Result<bool, AgentError>;

    /// Per-agent connectivity. Single-agent providers report only themselves.
    async fn agent_statuses(&self) -> Vec<AgentStatus> {
        vec![AgentStatus {
            id: self.provider_id().to_string(),
            connected: self.health_check().await.unwrap_or(false),
            default: true,
        }]
    }

    async fn list_sessions(&self) -> Result<Vec<AgentSession>, AgentError>;

    async fn create_session(&self, req: CreateSessionRequest) -> Result<AgentSession, AgentError>;

    /// Create a session on a specific agent. Single-agent providers only accept their own id.
    async fn create_session_for_agent(
        &self,
        agent: Option<&str>,
        req: CreateSessionRequest,
    ) -> Result<AgentSession, AgentError> {
        if let Some(requested) = agent
            && crate::config::normalize_agent_id(requested) != Some(self.provider_id())
        {
            return Err(AgentError::BadRequest(format!(
                "agent '{requested}' is not enabled on this broker"
            )));
        }
        self.create_session(req).await
    }

    async fn get_transcript(
        &self,
        session_id: &str,
        limit: Option<usize>,
    ) -> Result<Vec<TranscriptMessage>, AgentError>;

    async fn get_transcript_page(
        &self,
        session_id: &str,
        limit: Option<usize>,
        offset: usize,
    ) -> Result<crate::session_extras::TranscriptPage, AgentError> {
        let mut messages = self.get_transcript(session_id, None).await?;
        let total_count = messages.len();
        let end = total_count.saturating_sub(offset);
        let max = limit.unwrap_or(total_count);
        let start = end.saturating_sub(max);
        let page = if start <= end && end <= total_count {
            messages.drain(start..end).collect()
        } else {
            Vec::new()
        };
        Ok(crate::session_extras::TranscriptPage {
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
    ) -> Result<SendMessageResponse, AgentError>;

    async fn send_message_with_model(
        &self,
        session_id: &str,
        content: String,
        _model: Option<String>,
    ) -> Result<SendMessageResponse, AgentError> {
        self.send_message(session_id, content).await
    }

    /// Send after the user explicitly confirmed on a device that the session may
    /// run tools without approval. Only providers that gate on this override it.
    async fn send_confirmed_message(
        &self,
        session_id: &str,
        content: String,
        model: Option<String>,
    ) -> Result<SendMessageResponse, AgentError> {
        self.send_message_with_model(session_id, content, model)
            .await
    }

    async fn stop_session(&self, session_id: &str) -> Result<AgentSession, AgentError>;

    async fn respond_interaction(
        &self,
        session_id: &str,
        req: RespondInteractionRequest,
    ) -> Result<RespondInteractionResponse, AgentError>;

    async fn update_annotations(
        &self,
        _session_id: &str,
        _title: Option<&str>,
        _pinned: Option<bool>,
        _archived: Option<bool>,
    ) -> Result<(), AgentError> {
        Ok(())
    }

    async fn fork_session(
        &self,
        _session_id: &str,
        _title: Option<&str>,
    ) -> Result<String, AgentError> {
        Err(AgentError::BadRequest(
            "fork is not supported by this agent provider".to_string(),
        ))
    }

    async fn get_quota(&self) -> Result<QuotaResponse, AgentError> {
        Ok(QuotaResponse::default())
    }
}

pub(crate) fn parse_status(raw: &str) -> SessionStatus {
    match raw.trim().to_ascii_lowercase().as_str() {
        "running" => SessionStatus::Running,
        "waiting" => SessionStatus::Waiting,
        "error" => SessionStatus::Error,
        _ => SessionStatus::Idle,
    }
}
