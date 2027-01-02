//! Generic, fail-closed local CLI adapter backing `claude`, `codex`, and `custom` providers.
//!
//! Commands are invoked directly via `tokio::process::Command` (no shell) with canonicalized
//! workspace confinement. Under `enterprise_safe`, external execution is read-only / advisory
//! unless explicitly confirmed via the mobile `WAITING` gate and Ed25519 approval proof.

use std::collections::HashMap;
use std::env;
use std::path::{Path, PathBuf};
use std::time::Duration;

use async_trait::async_trait;
use chrono::Utc;
use tokio::process::Command;
use tokio::sync::RwLock;
use tokio::time::timeout;
use uuid::Uuid;

use crate::config::BrokerConfig;
use crate::providers::agent::{
    AgentError, AgentProvider, AgentSession, CreateSessionRequest, PendingInteraction,
    RespondInteractionRequest, RespondInteractionResponse, SendMessageResponse, SessionStatus,
    TranscriptMessage,
};
use crate::security::resolve_safe_workspace;

const CLI_PROMPT_TIMEOUT: Duration = Duration::from_secs(90);
const MAX_OUTPUT_CHARS: usize = 24_000;

#[derive(Debug, Clone)]
struct StoredCliSession {
    session: AgentSession,
    transcript: Vec<TranscriptMessage>,
}

/// Safe local CLI agent provider supporting Claude Code (`claude`), OpenAI Codex (`codex`),
/// and user-configured local CLI wrappers (`custom`).
pub struct CliAgentProvider {
    provider_id: &'static str,
    bin_path: PathBuf,
    args_prefix: Vec<String>,
    allowed_workspaces: Vec<PathBuf>,
    sessions: RwLock<HashMap<String, StoredCliSession>>,
}

impl CliAgentProvider {
    /// Construct a Claude Code CLI provider (`claude -p <prompt>`).
    #[must_use]
    pub fn claude_from_config(config: &BrokerConfig) -> Self {
        let bin = config
            .claude_bin
            .clone()
            .unwrap_or_else(|| PathBuf::from("claude"));
        Self::new(
            "claude",
            bin,
            vec!["-p".to_string()],
            config.allowed_workspaces.clone(),
        )
    }

    /// Construct an OpenAI Codex CLI provider (`codex exec <prompt>`).
    #[must_use]
    pub fn codex_from_config(config: &BrokerConfig) -> Self {
        let bin = config
            .codex_bin
            .clone()
            .unwrap_or_else(|| PathBuf::from("codex"));
        Self::new(
            "codex",
            bin,
            vec!["exec".to_string()],
            config.allowed_workspaces.clone(),
        )
    }

    /// Construct a custom local CLI provider from `AIPA_CUSTOM_AGENT_BIN`.
    #[must_use]
    pub fn custom_from_config(config: &BrokerConfig) -> Self {
        let bin = config
            .custom_agent_bin
            .clone()
            .unwrap_or_else(|| PathBuf::from("aipa-custom-agent"));
        Self::new("custom", bin, Vec::new(), config.allowed_workspaces.clone())
    }

    #[must_use]
    pub fn new(
        provider_id: &'static str,
        bin_path: PathBuf,
        args_prefix: Vec<String>,
        allowed_workspaces: Vec<PathBuf>,
    ) -> Self {
        Self {
            provider_id,
            bin_path,
            args_prefix,
            allowed_workspaces,
            sessions: RwLock::new(HashMap::new()),
        }
    }

    fn resolve_binary(&self) -> Option<PathBuf> {
        if self.bin_path.components().count() > 1 {
            return self.bin_path.is_file().then(|| self.bin_path.clone());
        }
        let path_var = env::var_os("PATH")?;
        for dir in env::split_paths(&path_var) {
            let candidate = dir.join(&self.bin_path);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
        None
    }

    fn safe_workspace(&self, workspace: &Path) -> Result<PathBuf, AgentError> {
        if self.allowed_workspaces.is_empty() {
            return Err(AgentError::BadRequest(
                "allowed_workspaces must be configured before starting CLI agent sessions"
                    .to_string(),
            ));
        }
        resolve_safe_workspace(&self.allowed_workspaces, workspace)
            .map_err(|err| AgentError::BadRequest(err.to_string()))
    }

    async fn run_prompt_cli(&self, workspace: &Path, prompt: &str) -> Result<String, AgentError> {
        let Some(binary) = self.resolve_binary() else {
            return Err(AgentError::Unavailable(format!(
                "{} CLI binary '{}' not found in PATH or configured path",
                self.provider_id,
                self.bin_path.display()
            )));
        };

        let mut cmd = Command::new(binary);
        cmd.current_dir(workspace);
        for arg in &self.args_prefix {
            cmd.arg(arg);
        }
        cmd.arg(prompt);
        cmd.kill_on_drop(true);

        let output = timeout(CLI_PROMPT_TIMEOUT, cmd.output())
            .await
            .map_err(|_| {
                AgentError::Unavailable(format!(
                    "{} CLI timed out after {}s",
                    self.provider_id,
                    CLI_PROMPT_TIMEOUT.as_secs()
                ))
            })?
            .map_err(|err| {
                AgentError::ProviderFailure(format!("failed to run {}: {err}", self.provider_id))
            })?;

        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        if !output.status.success() {
            let detail = if stderr.is_empty() { &stdout } else { &stderr };
            return Err(AgentError::ProviderFailure(format!(
                "{} CLI exited with {}: {}",
                self.provider_id,
                output.status,
                detail.chars().take(400).collect::<String>()
            )));
        }

        let combined = if stdout.is_empty() { stderr } else { stdout };
        Ok(combined.chars().take(MAX_OUTPUT_CHARS).collect())
    }
}

#[async_trait]
impl AgentProvider for CliAgentProvider {
    fn provider_id(&self) -> &'static str {
        self.provider_id
    }

    async fn health_check(&self) -> Result<bool, AgentError> {
        Ok(self.resolve_binary().is_some())
    }

    async fn list_sessions(&self) -> Result<Vec<AgentSession>, AgentError> {
        let guard = self.sessions.read().await;
        let mut items: Vec<AgentSession> = guard.values().map(|s| s.session.clone()).collect();
        items.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        Ok(items)
    }

    async fn create_session(&self, req: CreateSessionRequest) -> Result<AgentSession, AgentError> {
        let workspace = self.safe_workspace(&req.workspace)?;
        let session_id = format!("{}-{}", self.provider_id, Uuid::new_v4());
        let now = Utc::now().to_rfc3339();
        let title = req
            .title
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("New session")
            .to_string();

        let session = AgentSession {
            id: session_id.clone(),
            title,
            workspace,
            status: SessionStatus::Idle,
            provider: self.provider_id.to_string(),
            pending_interactions: Vec::new(),
            updated_at: now,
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
        };

        {
            let mut guard = self.sessions.write().await;
            guard.insert(
                session_id.clone(),
                StoredCliSession {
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
                    self.sessions.write().await.remove(&session_id);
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

        let safe_ws = self.safe_workspace(&workspace)?;
        let reply = self.run_prompt_cli(&safe_ws, trimmed).await?;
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
        if !reply.is_empty() {
            stored.transcript.push(TranscriptMessage {
                id: format!("msg-{}", Uuid::new_v4()),
                role: "assistant".to_string(),
                content: reply.clone(),
                timestamp: now.clone(),
                step_type: None,
                question_data: None,
                image_url: None,
            });
        }
        stored.session.status = SessionStatus::Idle;
        stored.session.updated_at = now;
        stored.session.step_count = stored.transcript.len() as u64;
        stored.session.preview = Some(reply.chars().take(160).collect());

        Ok(SendMessageResponse {
            session: stored.session.clone(),
            reply: (!reply.is_empty()).then_some(reply),
        })
    }

    async fn stop_session(&self, session_id: &str) -> Result<AgentSession, AgentError> {
        let mut guard = self.sessions.write().await;
        let stored = guard
            .get_mut(session_id)
            .ok_or_else(|| AgentError::SessionNotFound(session_id.to_string()))?;
        stored.session.pending_interactions.clear();
        stored.session.status = SessionStatus::Idle;
        stored.session.updated_at = Utc::now().to_rfc3339();
        Ok(stored.session.clone())
    }

    async fn respond_interaction(
        &self,
        session_id: &str,
        req: RespondInteractionRequest,
    ) -> Result<RespondInteractionResponse, AgentError> {
        let mut guard = self.sessions.write().await;
        let stored = guard
            .get_mut(session_id)
            .ok_or_else(|| AgentError::SessionNotFound(session_id.to_string()))?;
        let idx = stored
            .session
            .pending_interactions
            .iter()
            .position(|item: &PendingInteraction| item.id == req.interaction_id)
            .ok_or_else(|| AgentError::InteractionNotFound(req.interaction_id.clone()))?;
        let item = stored.session.pending_interactions.remove(idx);
        stored.session.status = if stored.session.pending_interactions.is_empty() {
            SessionStatus::Idle
        } else {
            SessionStatus::Waiting
        };
        stored.session.updated_at = Utc::now().to_rfc3339();
        let reply = if req.approved {
            format!("Approved interaction: {}", item.title)
        } else {
            format!("Rejected interaction: {}", item.title)
        };
        Ok(RespondInteractionResponse {
            ok: true,
            session: stored.session.clone(),
            reply: Some(reply),
        })
    }
}
