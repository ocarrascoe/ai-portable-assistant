use std::collections::HashSet;
use std::path::{Path, PathBuf};

use async_trait::async_trait;
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use chrono::{SecondsFormat, Utc};
use reqwest::Url;
use serde_json::{Value, json};
use uuid::Uuid;

use super::agent_host_transport::{AhpConnection, LocalHost, discover_hosts};
use super::{
    AgentError, AgentProvider, AgentSession, CreateSessionRequest, RespondInteractionRequest,
    RespondInteractionResponse, SendMessageResponse, SessionStatus, TranscriptMessage,
};
use crate::config::BrokerConfig;
use crate::security::resolve_safe_workspace;

const SESSION_PREFIX: &str = "ahp-session:/";
const CHAT_PREFIX: &str = "ahp-chat:/";
const SESSION_ID_PREFIX: &str = "ahp";
const STATUS_ERROR: u64 = 1 << 1;
const STATUS_RUNNING: u64 = 1 << 3;
const STATUS_INPUT_NEEDED: u64 = 1 << 4;
const STATUS_ARCHIVED: u64 = 1 << 6;

pub struct AgentHostProvider {
    allowed_workspaces: Vec<PathBuf>,
    user_data_dir: PathBuf,
    send_enabled: bool,
}

struct SessionAddress {
    host_id: String,
    session: String,
    chat: String,
}

/// A chat that passed the workspace and provider checks, with the connection
/// still subscribed to it.
struct CheckedChat {
    connection: AhpConnection,
    item: AgentSession,
    chat_uri: String,
    session: Value,
    chat: Value,
}

fn read_only_error() -> AgentError {
    AgentError::BadRequest("this Copilot Agent Host connection is read-only".to_string())
}

fn unsupported_error() -> AgentError {
    AgentError::BadRequest("this action is only available in VS Code".to_string())
}

/// Best-effort check of whether a turn could run tools without asking. Anything
/// other than a positively reported default approval mode counts as unattended.
fn runs_unattended(session: &Value, chat: &Value) -> bool {
    let mut asks_for_approval = false;
    for values in [session, chat]
        .iter()
        .filter_map(|state| state.pointer("/config/values"))
    {
        for key in ["effectiveApprovalMode", "autoApprove"] {
            match values.get(key) {
                None | Some(Value::Null) => {}
                Some(mode) if mode.as_str() == Some("default") => asks_for_approval = true,
                Some(_) => return true,
            }
        }
        if values.get("mode").and_then(Value::as_str) == Some("autopilot")
            || values.get("sandboxEnabled").and_then(Value::as_str) == Some("on")
            || values
                .pointer("/permissions/allow")
                .and_then(Value::as_array)
                .is_some_and(|allowed| !allowed.is_empty())
        {
            return true;
        }
    }
    !asks_for_approval
}

/// Reuse the model and agent of the latest turn; the host would otherwise fall
/// back to its default model.
fn outgoing_message(chat: &Value, content: &str) -> Value {
    let mut message = json!({"text": content, "origin": {"kind": "user"}});
    let previous = chat.pointer("/activeTurn/message").or_else(|| {
        chat.get("turns")
            .and_then(Value::as_array)
            .and_then(|turns| turns.last())
            .and_then(|turn| turn.get("message"))
    });
    for key in ["model", "agent"] {
        if let Some(value) = previous.and_then(|previous| previous.get(key)) {
            message[key] = value.clone();
        }
    }
    message
}

impl AgentHostProvider {
    #[must_use]
    pub fn from_config(config: &BrokerConfig) -> Self {
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_default();
        let user_data_dir = std::env::var_os("VSCODE_APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join("Library/Application Support"))
            .join("Code");
        Self {
            allowed_workspaces: config.allowed_workspaces.clone(),
            user_data_dir,
            send_enabled: config.copilot_agent_host_send,
        }
    }

    fn hosts(&self) -> Result<Vec<LocalHost>, AgentError> {
        if self.allowed_workspaces.is_empty() {
            return Err(AgentError::Unavailable(
                "Agent Host requires allowed workspaces".to_string(),
            ));
        }
        discover_hosts(&self.user_data_dir)
    }

    fn visible_workspace(&self, value: &Value) -> Option<PathBuf> {
        let dirs = value.get("workingDirectories")?.as_array()?;
        if dirs.is_empty() {
            return None;
        }
        let mut first = None;
        for dir in dirs {
            let uri = Url::parse(dir.as_str()?).ok()?;
            if uri.scheme() != "file" || uri.host_str().is_some_and(|host| host != "localhost") {
                return None;
            }
            let path = uri.to_file_path().ok()?;
            let safe = resolve_safe_workspace(&self.allowed_workspaces, &path).ok()?;
            if first.is_none() {
                first = Some(safe);
            }
        }
        first
    }

    fn session_items(&self, host: &LocalHost, summary: &Value) -> Vec<AgentSession> {
        let Some(workspace) = self.visible_workspace(summary) else {
            return Vec::new();
        };
        let Some(session_uri) = summary
            .get("resource")
            .and_then(Value::as_str)
            .filter(|value| valid_uri(value, SESSION_PREFIX))
        else {
            return Vec::new();
        };
        if summary.get("provider").and_then(Value::as_str) != Some("copilotcli") {
            return Vec::new();
        }
        let chats = summary.get("chats").and_then(Value::as_array);
        if summary.get("chats").is_some() && chats.is_none() {
            return Vec::new();
        }
        let mut result = Vec::new();
        if let Some(chats) = chats {
            for chat in chats {
                let Some(chat_uri) = chat
                    .get("resource")
                    .and_then(Value::as_str)
                    .filter(|value| valid_uri(value, CHAT_PREFIX))
                else {
                    continue;
                };
                if chat
                    .get("provider")
                    .and_then(Value::as_str)
                    .is_some_and(|p| p != "copilotcli")
                {
                    continue;
                }
                if chat.get("workingDirectories").is_some()
                    && self.visible_workspace(chat).is_none()
                {
                    continue;
                }
                result.push(make_session(
                    host,
                    session_uri,
                    chat_uri,
                    summary,
                    chat,
                    &workspace,
                ));
            }
        }
        if chats.is_none_or(|entries| entries.is_empty())
            && let Some(chat_uri) = summary
                .get("defaultChat")
                .and_then(Value::as_str)
                .filter(|value| valid_uri(value, CHAT_PREFIX))
        {
            result.push(make_session(
                host,
                session_uri,
                chat_uri,
                summary,
                summary,
                &workspace,
            ));
        }
        for session in &mut result {
            session.read_only = !self.send_enabled;
        }
        result
    }

    async fn checked_chat(&self, id: &str) -> Result<CheckedChat, AgentError> {
        let address = decode_address(id)?;
        let host = self
            .hosts()?
            .into_iter()
            .find(|host| host.id == address.host_id)
            .ok_or_else(|| AgentError::SessionNotFound(id.to_string()))?;
        let mut connection = AhpConnection::connect(&host).await?;
        let summary = connection
            .list_sessions()
            .await?
            .into_iter()
            .find(|value| value.get("resource").and_then(Value::as_str) == Some(&address.session))
            .ok_or_else(|| AgentError::SessionNotFound(id.to_string()))?;
        let item = self
            .session_items(&host, &summary)
            .into_iter()
            .find(|session| session.id == id)
            .ok_or_else(|| AgentError::SessionNotFound(id.to_string()))?;
        let session = connection.subscribe(&address.session).await?;
        if session.get("provider").and_then(Value::as_str) != Some("copilotcli")
            || self.visible_workspace(&session).is_none()
        {
            return Err(AgentError::SessionNotFound(id.to_string()));
        }
        if session.get("chats").is_some_and(|chats| !chats.is_array()) {
            return Err(AgentError::SessionNotFound(id.to_string()));
        }
        match session.get("chats").and_then(Value::as_array) {
            Some(chats) if !chats.is_empty() => {
                let chat = chats
                    .iter()
                    .find(|chat| {
                        chat.get("resource").and_then(Value::as_str) == Some(&address.chat)
                    })
                    .filter(|chat| {
                        chat.get("provider")
                            .and_then(Value::as_str)
                            .is_none_or(|provider| provider == "copilotcli")
                    })
                    .ok_or_else(|| AgentError::SessionNotFound(id.to_string()))?;
                if chat.get("workingDirectories").is_some()
                    && self.visible_workspace(chat).is_none()
                {
                    return Err(AgentError::SessionNotFound(id.to_string()));
                }
            }
            _ if session.get("defaultChat").and_then(Value::as_str) == Some(&address.chat) => {}
            _ => return Err(AgentError::SessionNotFound(id.to_string())),
        }
        let state = connection.subscribe(&address.chat).await?;
        if state.get("workingDirectories").is_some() && self.visible_workspace(&state).is_none() {
            return Err(AgentError::SessionNotFound(id.to_string()));
        }
        if state
            .get("provider")
            .and_then(Value::as_str)
            .is_some_and(|p| p != "copilotcli")
        {
            return Err(AgentError::SessionNotFound(id.to_string()));
        }
        Ok(CheckedChat {
            connection,
            item,
            chat_uri: address.chat,
            session,
            chat: state,
        })
    }

    async fn send(
        &self,
        id: &str,
        content: &str,
        model: Option<&str>,
        confirmed: bool,
    ) -> Result<SendMessageResponse, AgentError> {
        if !self.send_enabled {
            return Err(read_only_error());
        }
        if content.trim().is_empty() {
            return Err(AgentError::BadRequest("message is empty".to_string()));
        }
        if model.is_some_and(|model| !model.trim().is_empty()) {
            return Err(AgentError::BadRequest(
                "choose the model in VS Code".to_string(),
            ));
        }
        let mut checked = self.checked_chat(id).await?;
        if !confirmed && runs_unattended(&checked.session, &checked.chat) {
            return Err(AgentError::ConfirmationRequired(
                "this chat can run tools without asking".to_string(),
            ));
        }
        let message = outgoing_message(&checked.chat, content);
        let busy = checked.chat.get("activeTurn").is_some_and(Value::is_object);
        let action = if busy {
            json!({
                "type": "chat/pendingMessageSet",
                "kind": "queued",
                "id": Uuid::new_v4().to_string(),
                "message": message
            })
        } else {
            json!({
                "type": "chat/turnStarted",
                "turnId": Uuid::new_v4().to_string(),
                "startedAt": Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true),
                "message": message
            })
        };
        checked
            .connection
            .dispatch(&checked.chat_uri, action)
            .await?;
        checked.item.status = SessionStatus::Running;
        Ok(SendMessageResponse {
            session: checked.item,
            reply: busy.then(|| "Queued after the current turn".to_string()),
        })
    }
}

fn valid_uri(value: &str, prefix: &str) -> bool {
    value.strip_prefix(prefix).is_some_and(|id| {
        !id.is_empty()
            && id.len() <= 160
            && id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
    })
}

fn encode_address(host: &LocalHost, session: &str, chat: &str) -> String {
    format!(
        "{SESSION_ID_PREFIX}.{}.{}.{}",
        host.id,
        URL_SAFE_NO_PAD.encode(session),
        URL_SAFE_NO_PAD.encode(chat),
    )
}

fn decode_address(id: &str) -> Result<SessionAddress, AgentError> {
    let invalid = || AgentError::SessionNotFound(id.to_string());
    let mut parts = id.split('.');
    if parts.next() != Some(SESSION_ID_PREFIX) {
        return Err(invalid());
    }
    let host_id = parts
        .next()
        .filter(|id| id.len() == 64 && id.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or_else(invalid)?
        .to_string();
    let decode = |part: Option<&str>| -> Result<String, AgentError> {
        let bytes = URL_SAFE_NO_PAD
            .decode(part.ok_or_else(invalid)?)
            .map_err(|_| invalid())?;
        String::from_utf8(bytes).map_err(|_| invalid())
    };
    let session = decode(parts.next())?;
    let chat = decode(parts.next())?;
    if parts.next().is_some()
        || !valid_uri(&session, SESSION_PREFIX)
        || !valid_uri(&chat, CHAT_PREFIX)
    {
        return Err(invalid());
    }
    Ok(SessionAddress {
        host_id,
        session,
        chat,
    })
}

fn map_status(status: u64) -> SessionStatus {
    if status & STATUS_ERROR != 0 {
        SessionStatus::Error
    } else if status & STATUS_INPUT_NEEDED != 0 {
        SessionStatus::Waiting
    } else if status & STATUS_RUNNING != 0 {
        SessionStatus::Running
    } else if status & 1 != 0 {
        SessionStatus::Idle
    } else {
        SessionStatus::Error
    }
}

fn make_session(
    host: &LocalHost,
    session: &str,
    chat: &str,
    summary: &Value,
    entry: &Value,
    workspace: &Path,
) -> AgentSession {
    let status = entry
        .get("status")
        .and_then(Value::as_u64)
        .or_else(|| summary.get("status").and_then(Value::as_u64))
        .unwrap_or_default();
    AgentSession {
        id: encode_address(host, session, chat),
        title: entry
            .get("title")
            .and_then(Value::as_str)
            .or_else(|| summary.get("title").and_then(Value::as_str))
            .unwrap_or("Session")
            .to_string(),
        workspace: workspace.to_path_buf(),
        status: map_status(status),
        provider: "copilot".to_string(),
        pending_interactions: Vec::new(),
        updated_at: entry
            .get("modifiedAt")
            .and_then(Value::as_str)
            .or_else(|| summary.get("modifiedAt").and_then(Value::as_str))
            .unwrap_or_default()
            .to_string(),
        is_subagent: false,
        parent_session_id: None,
        step_count: 0,
        model: None,
        preview: None,
        pinned: false,
        archived: status & STATUS_ARCHIVED != 0,
        read_only: true,
        automation_name: None,
    }
}

fn transcript(state: &Value) -> Vec<TranscriptMessage> {
    let mut messages = Vec::new();
    let mut turns: Vec<&Value> = state
        .get("turns")
        .and_then(Value::as_array)
        .map_or_else(Vec::new, |turns| turns.iter().collect());
    turns.extend(state.get("activeTurn").filter(|turn| turn.is_object()));
    for (index, turn) in turns.into_iter().enumerate() {
        let id = turn
            .get("id")
            .and_then(Value::as_str)
            .map(str::to_string)
            .unwrap_or_else(|| format!("turn-{index}"));
        let timestamp = turn
            .get("startedAt")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        if let Some(content) = turn
            .pointer("/message/text")
            .and_then(Value::as_str)
            .filter(|text| !text.is_empty())
        {
            messages.push(transcript_message(
                format!("{id}-user"),
                "user",
                content.to_string(),
                &timestamp,
            ));
        }
        let content = turn
            .get("responseParts")
            .and_then(Value::as_array)
            .map(|parts| {
                parts
                    .iter()
                    .filter(|part| part.get("kind").and_then(Value::as_str) == Some("markdown"))
                    .filter_map(|part| part.get("content").and_then(Value::as_str))
                    .collect::<String>()
            })
            .unwrap_or_default();
        if !content.is_empty() {
            messages.push(transcript_message(
                format!("{id}-assistant"),
                "assistant",
                content,
                &timestamp,
            ));
        }
    }
    let queued = state.get("queuedMessages").and_then(Value::as_array);
    for (index, pending) in queued.into_iter().flatten().enumerate() {
        if let Some(content) = pending.pointer("/message/text").and_then(Value::as_str) {
            messages.push(transcript_message(
                format!("queued-{index}"),
                "user",
                content.to_string(),
                "",
            ));
        }
    }
    messages
}

fn transcript_message(
    id: String,
    role: &str,
    content: String,
    timestamp: &str,
) -> TranscriptMessage {
    TranscriptMessage {
        id,
        role: role.to_string(),
        content,
        timestamp: timestamp.to_string(),
        step_type: None,
        question_data: None,
        image_url: None,
    }
}

#[async_trait]
impl AgentProvider for AgentHostProvider {
    fn provider_id(&self) -> &'static str {
        "copilot"
    }

    async fn health_check(&self) -> Result<bool, AgentError> {
        for host in self.hosts()? {
            if AhpConnection::connect(&host).await.is_ok() {
                return Ok(true);
            }
        }
        Ok(false)
    }

    async fn list_sessions(&self) -> Result<Vec<AgentSession>, AgentError> {
        let mut sessions = Vec::new();
        let mut seen = HashSet::new();
        let mut connected = false;
        for host in self.hosts()? {
            let mut connection = match AhpConnection::connect(&host).await {
                Ok(connection) => connection,
                Err(_) => {
                    tracing::warn!("a discovered local Agent Host endpoint is unreachable");
                    continue;
                }
            };
            connected = true;
            for summary in connection.list_sessions().await? {
                for session in self.session_items(&host, &summary) {
                    if !seen.insert(session.id.clone()) {
                        return Err(AgentError::ProviderFailure(
                            "duplicate Agent Host chat".to_string(),
                        ));
                    }
                    sessions.push(session);
                }
            }
        }
        if !connected {
            return Err(AgentError::Unavailable(
                "no local Agent Host is reachable".to_string(),
            ));
        }
        sessions.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        Ok(sessions)
    }

    async fn get_transcript(
        &self,
        id: &str,
        limit: Option<usize>,
    ) -> Result<Vec<TranscriptMessage>, AgentError> {
        let mut messages = transcript(&self.checked_chat(id).await?.chat);
        if let Some(max) = limit {
            let start = messages.len().saturating_sub(max);
            messages.drain(..start);
        }
        Ok(messages)
    }

    async fn create_session(&self, _: CreateSessionRequest) -> Result<AgentSession, AgentError> {
        Err(unsupported_error())
    }
    async fn send_message(
        &self,
        id: &str,
        content: String,
    ) -> Result<SendMessageResponse, AgentError> {
        self.send(id, &content, None, false).await
    }
    async fn send_message_with_model(
        &self,
        id: &str,
        content: String,
        model: Option<String>,
    ) -> Result<SendMessageResponse, AgentError> {
        self.send(id, &content, model.as_deref(), false).await
    }
    async fn send_confirmed_message(
        &self,
        id: &str,
        content: String,
        model: Option<String>,
    ) -> Result<SendMessageResponse, AgentError> {
        self.send(id, &content, model.as_deref(), true).await
    }
    async fn stop_session(&self, id: &str) -> Result<AgentSession, AgentError> {
        if !self.send_enabled {
            return Err(read_only_error());
        }
        let mut checked = self.checked_chat(id).await?;
        if let Some(turn_id) = checked.chat.pointer("/activeTurn/id").cloned() {
            let action = json!({"type": "chat/turnCancelled", "turnId": turn_id, "duration": 0});
            checked
                .connection
                .dispatch(&checked.chat_uri, action)
                .await?;
            checked.item.status = SessionStatus::Idle;
        }
        Ok(checked.item)
    }
    async fn respond_interaction(
        &self,
        _: &str,
        _: RespondInteractionRequest,
    ) -> Result<RespondInteractionResponse, AgentError> {
        Err(unsupported_error())
    }
    async fn update_annotations(
        &self,
        _: &str,
        _: Option<&str>,
        _: Option<bool>,
        _: Option<bool>,
    ) -> Result<(), AgentError> {
        Err(unsupported_error())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workspace_scope_requires_every_directory_to_be_allowed() {
        let root = tempfile::tempdir().unwrap();
        let allowed = root.path().join("allowed");
        let other = root.path().join("other");
        std::fs::create_dir(&allowed).unwrap();
        std::fs::create_dir(&other).unwrap();
        let provider = AgentHostProvider {
            allowed_workspaces: vec![allowed.clone()],
            user_data_dir: root.path().to_path_buf(),
            send_enabled: false,
        };
        let allowed_uri = Url::from_directory_path(&allowed).unwrap().to_string();
        let other_uri = Url::from_directory_path(&other).unwrap().to_string();
        assert!(
            provider
                .visible_workspace(&json!({"workingDirectories": [allowed_uri]}))
                .is_some()
        );
        assert!(
            provider
                .visible_workspace(&json!({"workingDirectories": []}))
                .is_none()
        );
        assert!(
            provider
                .visible_workspace(&json!({"workingDirectories": [
                    Url::from_directory_path(&allowed).unwrap().to_string(), other_uri
                ]}))
                .is_none()
        );
        assert!(
            provider
                .visible_workspace(&json!({"workingDirectories": ["https://example.org"]}))
                .is_none()
        );
    }

    #[test]
    fn transcript_excludes_tool_output_and_reasoning_but_shows_pending_text() {
        let state = json!({
            "turns": [{
                "id": "turn-1",
                "message": {"text": "question"},
                "responseParts": [
                    {"kind": "markdown", "content": "answer"},
                    {"kind": "reasoning", "content": "private reasoning"},
                    {"kind": "tool", "content": "tool output"}
                ]
            }],
            "activeTurn": {"id": "turn-2", "message": {"text": "running"}},
            "queuedMessages": [{"id": "q1", "message": {"text": "next"}}]
        });
        let contents: Vec<String> = transcript(&state).into_iter().map(|m| m.content).collect();
        assert_eq!(contents, ["question", "answer", "running", "next"]);
    }

    #[test]
    fn only_a_reported_default_approval_mode_is_attended() {
        let config = |values: Value| json!({"config": {"values": values}});
        let default = config(json!({"autoApprove": "default", "mode": "interactive"}));
        assert!(!runs_unattended(&default, &json!({})));
        for risky in [
            json!({"autoApprove": "autoApprove"}),
            json!({"effectiveApprovalMode": "assisted", "autoApprove": "default"}),
            json!({"autoApprove": "default", "mode": "autopilot"}),
            json!({"autoApprove": "default", "permissions": {"allow": ["shell"]}}),
        ] {
            assert!(
                runs_unattended(&config(risky.clone()), &json!({})),
                "{risky}"
            );
            assert!(runs_unattended(&default, &config(risky.clone())), "{risky}");
        }
        assert!(runs_unattended(&json!({}), &json!({})));
    }

    #[test]
    fn rejects_invalid_session_addresses() {
        assert!(decode_address("ahp.malformed").is_err());
        let id = format!(
            "ahp.{}.{}.{}",
            "a".repeat(64),
            URL_SAFE_NO_PAD.encode("ahp-session:/one"),
            URL_SAFE_NO_PAD.encode("ahp-chat:/../other")
        );
        assert!(decode_address(&id).is_err());
    }
}
