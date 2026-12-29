//! Routes sessions across several enabled coding agents (e.g. company Copilot plus a personal
//! Antigravity install). New sessions go to the agent the user picks; every other operation is
//! forwarded to the agent that owns the session.

use std::collections::HashMap;
use std::sync::{Arc, RwLock};

use async_trait::async_trait;
use tracing::warn;

use super::{
    AgentError, AgentProvider, AgentSession, AgentStatus, CreateSessionRequest, QuotaResponse,
    RespondInteractionRequest, RespondInteractionResponse, SendMessageResponse, TranscriptMessage,
};
use crate::config::normalize_agent_id;
use crate::session_extras::TranscriptPage;

pub struct AgentRouter {
    /// Enabled agents; the first entry is the default for new sessions.
    providers: Vec<Arc<dyn AgentProvider>>,
    owners: RwLock<HashMap<String, usize>>,
}

impl AgentRouter {
    /// # Panics
    /// Panics if `providers` is empty.
    #[must_use]
    pub fn new(providers: Vec<Arc<dyn AgentProvider>>) -> Self {
        assert!(
            !providers.is_empty(),
            "AgentRouter needs at least one provider"
        );
        Self {
            providers,
            owners: RwLock::new(HashMap::new()),
        }
    }

    fn index_of(&self, agent: &str) -> Option<usize> {
        let id = normalize_agent_id(agent)?;
        self.providers.iter().position(|p| p.provider_id() == id)
    }

    fn remember(&self, idx: usize, session_ids: impl IntoIterator<Item = String>) {
        if let Ok(mut owners) = self.owners.write() {
            for id in session_ids {
                owners.insert(id, idx);
            }
        }
    }

    fn cached_owner(&self, session_id: &str) -> Option<usize> {
        self.owners.read().ok()?.get(session_id).copied()
    }

    async fn owner_of(&self, session_id: &str) -> Result<usize, AgentError> {
        if let Some(idx) = self.cached_owner(session_id) {
            if self.providers[idx]
                .list_sessions()
                .await?
                .iter()
                .any(|session| session.id == session_id)
            {
                return Ok(idx);
            }
            if let Ok(mut owners) = self.owners.write() {
                owners.remove(session_id);
            }
            return Err(AgentError::SessionNotFound(session_id.to_string()));
        }
        let mut first_err = None;
        let mut any_ok = false;
        for (idx, provider) in self.providers.iter().enumerate() {
            match provider.list_sessions().await {
                Ok(sessions) => {
                    any_ok = true;
                    let found = sessions.iter().any(|s| s.id == session_id);
                    self.remember(idx, sessions.into_iter().map(|s| s.id));
                    if found {
                        return Ok(idx);
                    }
                }
                Err(err) => {
                    first_err.get_or_insert(err);
                }
            }
        }
        if !any_ok && let Some(err) = first_err {
            return Err(err);
        }
        Err(AgentError::SessionNotFound(session_id.to_string()))
    }

    async fn owner(&self, session_id: &str) -> Result<&Arc<dyn AgentProvider>, AgentError> {
        let idx = self.owner_of(session_id).await?;
        Ok(&self.providers[idx])
    }
}

#[async_trait]
impl AgentProvider for AgentRouter {
    fn provider_id(&self) -> &'static str {
        self.providers[0].provider_id()
    }

    async fn health_check(&self) -> Result<bool, AgentError> {
        for provider in &self.providers {
            if provider.health_check().await.unwrap_or(false) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    async fn agent_statuses(&self) -> Vec<AgentStatus> {
        let mut statuses = Vec::with_capacity(self.providers.len());
        for (idx, provider) in self.providers.iter().enumerate() {
            statuses.push(AgentStatus {
                id: provider.provider_id().to_string(),
                connected: provider.health_check().await.unwrap_or(false),
                default: idx == 0,
            });
        }
        statuses
    }

    /// Merge sessions from every agent; one unreachable agent must not hide the others.
    async fn list_sessions(&self) -> Result<Vec<AgentSession>, AgentError> {
        let mut merged = Vec::new();
        let mut seen: HashMap<String, usize> = HashMap::new();
        let mut first_err = None;
        let mut any_ok = false;
        for (idx, provider) in self.providers.iter().enumerate() {
            match provider.list_sessions().await {
                Ok(sessions) => {
                    any_ok = true;
                    for session in &sessions {
                        if seen.insert(session.id.clone(), idx).is_some() {
                            return Err(AgentError::ProviderFailure(
                                "duplicate session id across agent providers; refusing ambiguous ownership"
                                    .to_string(),
                            ));
                        }
                    }
                    self.remember(idx, sessions.iter().map(|s| s.id.clone()));
                    merged.extend(sessions);
                }
                Err(err) => {
                    warn!(
                        "agent '{}' failed to list sessions: {err}",
                        provider.provider_id()
                    );
                    first_err.get_or_insert(err);
                }
            }
        }
        match (any_ok, first_err) {
            (false, Some(err)) => Err(err),
            _ => Ok(merged),
        }
    }

    async fn create_session(&self, req: CreateSessionRequest) -> Result<AgentSession, AgentError> {
        self.create_session_for_agent(None, req).await
    }

    async fn create_session_for_agent(
        &self,
        agent: Option<&str>,
        req: CreateSessionRequest,
    ) -> Result<AgentSession, AgentError> {
        let idx = match agent {
            Some(requested) => self.index_of(requested).ok_or_else(|| {
                AgentError::BadRequest(format!("agent '{requested}' is not enabled on this broker"))
            })?,
            None => 0,
        };
        let session = self.providers[idx].create_session(req).await?;
        self.remember(idx, [session.id.clone()]);
        Ok(session)
    }

    async fn get_transcript(
        &self,
        session_id: &str,
        limit: Option<usize>,
    ) -> Result<Vec<TranscriptMessage>, AgentError> {
        self.owner(session_id)
            .await?
            .get_transcript(session_id, limit)
            .await
    }

    async fn get_transcript_page(
        &self,
        session_id: &str,
        limit: Option<usize>,
        offset: usize,
    ) -> Result<TranscriptPage, AgentError> {
        self.owner(session_id)
            .await?
            .get_transcript_page(session_id, limit, offset)
            .await
    }

    async fn send_message(
        &self,
        session_id: &str,
        content: String,
    ) -> Result<SendMessageResponse, AgentError> {
        self.owner(session_id)
            .await?
            .send_message(session_id, content)
            .await
    }

    async fn send_message_with_model(
        &self,
        session_id: &str,
        content: String,
        model: Option<String>,
    ) -> Result<SendMessageResponse, AgentError> {
        self.owner(session_id)
            .await?
            .send_message_with_model(session_id, content, model)
            .await
    }

    async fn send_confirmed_message(
        &self,
        session_id: &str,
        content: String,
        model: Option<String>,
    ) -> Result<SendMessageResponse, AgentError> {
        self.owner(session_id)
            .await?
            .send_confirmed_message(session_id, content, model)
            .await
    }

    async fn stop_session(&self, session_id: &str) -> Result<AgentSession, AgentError> {
        self.owner(session_id).await?.stop_session(session_id).await
    }

    async fn respond_interaction(
        &self,
        session_id: &str,
        req: RespondInteractionRequest,
    ) -> Result<RespondInteractionResponse, AgentError> {
        self.owner(session_id)
            .await?
            .respond_interaction(session_id, req)
            .await
    }

    async fn update_annotations(
        &self,
        session_id: &str,
        title: Option<&str>,
        pinned: Option<bool>,
        archived: Option<bool>,
    ) -> Result<(), AgentError> {
        match self.owner(session_id).await {
            Ok(provider) => {
                provider
                    .update_annotations(session_id, title, pinned, archived)
                    .await
            }
            // Annotations are also stored locally by the route, as with a single agent.
            Err(AgentError::SessionNotFound(_)) => Ok(()),
            Err(err) => Err(err),
        }
    }

    async fn fork_session(
        &self,
        session_id: &str,
        title: Option<&str>,
    ) -> Result<String, AgentError> {
        let idx = self.owner_of(session_id).await?;
        let new_id = self.providers[idx].fork_session(session_id, title).await?;
        self.remember(idx, [new_id.clone()]);
        Ok(new_id)
    }

    async fn get_quota(&self) -> Result<QuotaResponse, AgentError> {
        let mut fallback = None;
        for provider in &self.providers {
            match provider.get_quota().await {
                Ok(quota) if quota.available => return Ok(quota),
                Ok(quota) => {
                    fallback.get_or_insert(quota);
                }
                Err(err) => {
                    warn!(
                        "agent '{}' quota unavailable: {err}",
                        provider.provider_id()
                    );
                }
            }
        }
        Ok(fallback.unwrap_or_default())
    }
}
