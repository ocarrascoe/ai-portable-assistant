use std::convert::Infallible;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use axum::Json;
use axum::Router;
use axum::body::Body;
use axum::extract::{DefaultBodyLimit, Multipart, Path, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch, post};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use tokio_stream::StreamExt as _;
use tokio_stream::wrappers::BroadcastStream;
use tracing::warn;

use crate::AppState;
use crate::approval_auth::ApprovalAuthError;
use crate::notifications::format_notification_message;
use crate::providers::agent::{
    AgentError, AgentSession, CreateSessionRequest, RespondInteractionRequest, SessionStatus,
    TranscriptMessage,
};
use crate::security::{self, AuditEntry, append_audit_log};
use crate::session_extras::{
    default_antigravity_brain_dir, default_antigravity_db_path, enrich_sessions_metadata,
    list_session_artifacts, read_session_artifact, read_session_artifact_image,
    read_session_attachment, save_conversation_model, save_session_annotation,
    save_session_attachment, validate_single_segment_id,
};

const DEVICE_ID_HEADER: &str = "X-Device-Id";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StateStreamEvent {
    pub event_type: String,
    pub session_id: String,
    pub status: SessionStatus,
    pub summary: String,
    pub pending_count: usize,
    pub timestamp: String,
}

#[derive(Debug, Serialize)]
struct SessionsListResponse {
    sessions: Vec<AgentSession>,
}

#[derive(Debug, Deserialize)]
struct CreateSessionPayload {
    workspace: PathBuf,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    initial_prompt: Option<String>,
    #[serde(default)]
    model: Option<String>,
    /// Agent that should own the new chat; defaults to the broker's default agent.
    #[serde(default)]
    agent: Option<String>,
}

#[derive(Debug, Deserialize)]
struct TranscriptQuery {
    #[serde(default)]
    limit: Option<usize>,
    #[serde(default)]
    offset: usize,
}

#[derive(Debug, Default, Deserialize)]
struct WorkspacesQuery {
    #[serde(default)]
    agent: Option<String>,
}

#[derive(Debug, Serialize)]
struct TranscriptResponse {
    session_id: String,
    messages: Vec<TranscriptMessage>,
    total_count: usize,
    has_more: bool,
    is_running: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    current_action: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SendMessagePayload {
    message: String,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    confirm_unattended: bool,
}

#[derive(Debug, Deserialize)]
struct SetModelPayload {
    model: String,
}

#[derive(Debug, Deserialize)]
struct AnnotationsPatchPayload {
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    pinned: Option<bool>,
    #[serde(default)]
    archived: Option<bool>,
}

#[derive(Debug, Default, Deserialize)]
struct ForkSessionPayload {
    #[serde(default)]
    title: Option<String>,
}

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route(
            "/v1/agents/sessions",
            get(list_sessions_handler).post(create_session_handler),
        )
        .route("/v1/agents/workspaces", get(list_workspaces_handler))
        .route("/v1/agents/quota", get(get_quota_handler))
        .route(
            "/v1/agents/sessions/{id}/transcript",
            get(get_transcript_handler),
        )
        .route(
            "/v1/agents/sessions/{id}/messages",
            post(send_message_handler),
        )
        .route("/v1/agents/sessions/{id}/model", post(set_model_handler))
        .route(
            "/v1/agents/sessions/{id}/annotations",
            patch(patch_session_annotations_handler),
        )
        .route("/v1/agents/sessions/{id}/fork", post(fork_session_handler))
        .route(
            "/v1/agents/sessions/{id}/artifacts",
            get(list_artifacts_handler),
        )
        .route(
            "/v1/agents/sessions/{id}/artifacts/{name}",
            get(read_artifact_handler),
        )
        .route(
            "/v1/agents/sessions/{id}/artifacts/image/{name}",
            get(read_artifact_image_handler),
        )
        .route(
            "/v1/agents/sessions/{id}/attachments",
            post(upload_attachment_handler).layer(DefaultBodyLimit::max(55 * 1024 * 1024)),
        )
        .route(
            "/v1/agents/sessions/{id}/attachments/{name}",
            get(get_attachment_handler),
        )
        .route("/v1/agents/sessions/{id}/stop", post(stop_session_handler))
        .route(
            "/v1/agents/sessions/{id}/interactions/respond",
            post(respond_interaction_handler),
        )
        .route("/v1/state/stream", get(state_stream_handler))
}

pub(crate) fn extract_device_id(headers: &HeaderMap) -> String {
    let raw = headers
        .get(DEVICE_ID_HEADER)
        .and_then(|val| val.to_str().ok())
        .map(str::trim)
        .unwrap_or("");
    let clean: String = raw.chars().filter(|ch| !ch.is_control()).take(64).collect();
    let trimmed = clean.trim();
    if trimmed.is_empty() {
        "unknown-device".to_string()
    } else {
        trimmed.to_string()
    }
}

pub(crate) fn record_audit(state: &AppState, device_id: &str, action: &str, outcome: &str) {
    let entry = AuditEntry::new(device_id, action, outcome);
    if let Err(err) = append_audit_log(&state.config.audit_log_path, &entry) {
        warn!("failed to append audit log entry: {err}");
    }
}

pub(crate) fn emit_state_event(
    state: &AppState,
    event_type: &str,
    session: &AgentSession,
    raw_detail: &str,
) {
    let summary = format_notification_message(state.config.profile, &session.title, raw_detail);
    let event = StateStreamEvent {
        event_type: event_type.to_string(),
        session_id: session.id.clone(),
        status: session.status,
        summary,
        pending_count: session.pending_interactions.len(),
        timestamp: Utc::now().to_rfc3339(),
    };
    let _ = state.state_tx.send(event);
}

async fn list_sessions_handler(State(state): State<Arc<AppState>>) -> Response {
    match state.agent_provider.list_sessions().await {
        Ok(mut sessions) => {
            enrich_sessions_metadata(
                &mut sessions,
                &default_antigravity_db_path(),
                &default_antigravity_brain_dir(),
                &state.config.annotations_file_path(),
                state.config.is_agent_enabled("antigravity"),
            );
            for session in &mut sessions {
                state
                    .approval_authority
                    .enrich_session_challenges(session)
                    .await;
            }
            Json(SessionsListResponse { sessions }).into_response()
        }
        Err(err) => err.into_response(),
    }
}

async fn get_quota_handler(State(state): State<Arc<AppState>>) -> Response {
    match state.agent_provider.get_quota().await {
        Ok(quota) => Json(quota).into_response(),
        Err(err) => err.into_response(),
    }
}

async fn list_workspaces_handler(
    State(state): State<Arc<AppState>>,
    Query(query): Query<WorkspacesQuery>,
) -> Response {
    let agent = match query.agent.as_deref() {
        Some(raw) => match crate::config::normalize_agent_id(raw) {
            Some(id) if state.config.is_agent_enabled(id) => id,
            _ => {
                return AgentError::BadRequest(format!(
                    "agent '{}' is not enabled on this broker",
                    raw
                ))
                .into_response();
            }
        },
        None => state.config.default_agent_id(),
    };
    let roots = state
        .config
        .agent_workspace_allowlist(agent)
        .unwrap_or(&state.config.allowed_workspaces);
    let mut items: Vec<serde_json::Value> = Vec::new();
    for root in roots {
        if !root.is_dir() {
            continue;
        }
        let root_name = root
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("Workspace")
            .to_string();
        items.push(serde_json::json!({
            "name": root_name,
            "path": root.display().to_string(),
        }));
        collect_workspace_projects(root, 0, 3, &mut items);
    }
    Json(serde_json::json!({ "workspaces": items })).into_response()
}

fn collect_workspace_projects(
    dir: &std::path::Path,
    depth: usize,
    max_depth: usize,
    out: &mut Vec<serde_json::Value>,
) {
    if depth >= max_depth || out.len() >= 40 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if entry.file_type().map(|ft| ft.is_symlink()).unwrap_or(true) {
            continue;
        }
        let p = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if !p.is_dir() || name.starts_with('.') || name == "node_modules" || name == "target" {
            continue;
        }
        let is_project = p.join(".git").exists()
            || p.join("package.json").exists()
            || p.join("Cargo.toml").exists()
            || p.join("pyproject.toml").exists()
            || p.join("ROADMAP.md").exists();
        if is_project {
            out.push(serde_json::json!({
                "name": name,
                "path": p.display().to_string(),
            }));
        } else {
            collect_workspace_projects(&p, depth + 1, max_depth, out);
        }
    }
}

/// Resolve the agent for a new session and confine its workspace to the global allowlist and,
/// when configured, to that agent's own allowlist (e.g. personal Antigravity only on personal repos).
pub(crate) fn resolve_agent_workspace(
    state: &AppState,
    requested_agent: Option<&str>,
    workspace: &std::path::Path,
) -> Result<(&'static str, PathBuf), Response> {
    let agent = match requested_agent.map(str::trim).filter(|raw| !raw.is_empty()) {
        Some(raw) => match crate::config::normalize_agent_id(raw) {
            Some(id) if state.config.is_agent_enabled(id) => id,
            _ => {
                return Err(AgentError::BadRequest(format!(
                    "agent '{raw}' is not enabled on this broker"
                ))
                .into_response());
            }
        },
        None => state.config.default_agent_id(),
    };
    let safe = security::resolve_safe_workspace(&state.config.allowed_workspaces, workspace)
        .map_err(IntoResponse::into_response)?;
    if let Some(agent_roots) = state.config.agent_workspace_allowlist(agent) {
        security::resolve_safe_workspace(agent_roots, &safe)
            .map_err(IntoResponse::into_response)?;
    }
    Ok((agent, safe))
}

pub(crate) async fn require_visible_session(
    state: &AppState,
    id: &str,
) -> Result<AgentSession, Response> {
    let safe_id =
        validate_single_segment_id(id, "session_id").map_err(IntoResponse::into_response)?;
    let sessions = state
        .agent_provider
        .list_sessions()
        .await
        .map_err(IntoResponse::into_response)?;
    let session = sessions
        .into_iter()
        .find(|session| session.id == safe_id)
        .ok_or_else(|| AgentError::SessionNotFound(safe_id.to_string()).into_response())?;
    let Some(agent) = crate::config::normalize_agent_id(&session.provider) else {
        return Err(AgentError::SessionNotFound(safe_id.to_string()).into_response());
    };
    if !state.config.is_agent_enabled(agent) {
        return Err(AgentError::SessionNotFound(safe_id.to_string()).into_response());
    }
    let roots = state
        .config
        .agent_workspace_allowlist(agent)
        .unwrap_or(&state.config.allowed_workspaces);
    if security::resolve_safe_workspace(roots, &session.workspace).is_err() {
        return Err(AgentError::SessionNotFound(safe_id.to_string()).into_response());
    }
    Ok(session)
}

pub(crate) async fn require_writable_session(
    state: &AppState,
    id: &str,
) -> Result<AgentSession, Response> {
    let session = require_visible_session(state, id).await?;
    if session.read_only {
        return Err(AgentError::BadRequest("session is read-only".to_string()).into_response());
    }
    Ok(session)
}

async fn create_session_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(payload): Json<CreateSessionPayload>,
) -> Response {
    let device_id = extract_device_id(&headers);
    let (agent, safe_workspace) =
        match resolve_agent_workspace(&state, payload.agent.as_deref(), &payload.workspace) {
            Ok(resolved) => resolved,
            Err(response) => {
                record_audit(&state, &device_id, "workspace_access", "denied");
                return response;
            }
        };

    let req = CreateSessionRequest {
        workspace: safe_workspace,
        title: payload.title,
        initial_prompt: payload.initial_prompt,
        model: payload.model,
    };

    match state
        .agent_provider
        .create_session_for_agent(state.config.explicit_agent(agent), req)
        .await
    {
        Ok(mut session) => {
            state
                .approval_authority
                .enrich_session_challenges(&mut session)
                .await;
            let detail = session
                .pending_interactions
                .first()
                .map_or("Session created", |item| item.title.as_str());
            emit_state_event(&state, "session_updated", &session, detail);
            record_audit(&state, &device_id, "session_create", "allowed");
            (StatusCode::CREATED, Json(session)).into_response()
        }
        Err(err) => {
            record_audit(&state, &device_id, "session_create", "error");
            err.into_response()
        }
    }
}

async fn get_transcript_handler(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Query(query): Query<TranscriptQuery>,
) -> Response {
    let session = match require_visible_session(&state, &id).await {
        Ok(session) => session,
        Err(response) => return response,
    };
    match state
        .agent_provider
        .get_transcript_page(&session.id, query.limit, query.offset)
        .await
    {
        Ok(page) => Json(TranscriptResponse {
            session_id: session.id,
            messages: page.messages,
            total_count: page.total_count,
            has_more: page.has_more,
            is_running: page.is_running,
            current_action: page.current_action,
        })
        .into_response(),
        Err(err) => err.into_response(),
    }
}

async fn send_message_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(payload): Json<SendMessagePayload>,
) -> Response {
    let device_id = extract_device_id(&headers);
    let session = match require_writable_session(&state, &id).await {
        Ok(session) => session,
        Err(response) => {
            record_audit(&state, &device_id, "session_message", "denied");
            return response;
        }
    };
    let sent = if payload.confirm_unattended {
        record_audit(
            &state,
            &device_id,
            "session_message",
            "confirmed_unattended",
        );
        state
            .agent_provider
            .send_confirmed_message(&session.id, payload.message, payload.model)
            .await
    } else {
        state
            .agent_provider
            .send_message_with_model(&session.id, payload.message, payload.model)
            .await
    };
    match sent {
        Ok(mut res) => {
            state
                .approval_authority
                .enrich_session_challenges(&mut res.session)
                .await;
            let detail = res
                .session
                .pending_interactions
                .first()
                .map(|item| item.title.as_str())
                .or(res.reply.as_deref())
                .unwrap_or("Session updated");
            emit_state_event(&state, "session_updated", &res.session, detail);
            record_audit(
                &state,
                &device_id,
                "session_message",
                res.session.status.as_str(),
            );
            Json(res).into_response()
        }
        Err(err) => {
            record_audit(&state, &device_id, "session_message", "error");
            err.into_response()
        }
    }
}

async fn stop_session_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Response {
    let device_id = extract_device_id(&headers);
    let session = match require_writable_session(&state, &id).await {
        Ok(session) => session,
        Err(response) => {
            record_audit(&state, &device_id, "session_stop", "denied");
            return response;
        }
    };
    match state.agent_provider.stop_session(&session.id).await {
        Ok(session) => {
            emit_state_event(&state, "session_stopped", &session, "Session stopped");
            record_audit(&state, &device_id, "session_stop", "stopped");
            Json(session).into_response()
        }
        Err(err) => err.into_response(),
    }
}

async fn respond_interaction_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(payload): Json<RespondInteractionRequest>,
) -> Response {
    let mut device_id = extract_device_id(&headers);
    let action = format!("interaction_respond:{id}:{}", payload.interaction_id);
    let approved = payload.approved;

    let session = match require_writable_session(&state, &id).await {
        Ok(session) => session,
        Err(response) => {
            record_audit(&state, &device_id, &action, "denied");
            return response;
        }
    };

    if approved {
        let require_proof = state.config.profile.is_enterprise_safe();
        match payload.approval_proof.as_ref() {
            Some(proof) => {
                match state
                    .approval_authority
                    .verify_and_consume(&session.id, &payload.interaction_id, proof)
                    .await
                {
                    Ok(verified_device) => {
                        device_id = verified_device;
                    }
                    Err(err) => {
                        record_audit(&state, &device_id, &action, "approval_proof_rejected");
                        return err.into_response();
                    }
                }
            }
            None if require_proof => {
                record_audit(&state, &device_id, &action, "approval_proof_missing");
                return ApprovalAuthError::ProofRequired.into_response();
            }
            None => {}
        }
    }

    match state
        .agent_provider
        .respond_interaction(&session.id, payload)
        .await
    {
        Ok(mut res) => {
            state
                .approval_authority
                .enrich_session_challenges(&mut res.session)
                .await;
            let outcome = if approved { "approved" } else { "rejected" };
            let detail = if approved {
                "Interaction approved"
            } else {
                "Interaction rejected"
            };
            emit_state_event(&state, "interaction_resolved", &res.session, detail);
            record_audit(&state, &device_id, &action, outcome);
            Json(res).into_response()
        }
        Err(err) => {
            record_audit(&state, &device_id, &action, "error");
            err.into_response()
        }
    }
}

async fn set_model_handler(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(payload): Json<SetModelPayload>,
) -> Response {
    let device_id = extract_device_id(&headers);
    let safe_id = match require_writable_session(&state, &id).await {
        Ok(session) => session.id,
        Err(response) => {
            record_audit(&state, &device_id, "session_set_model", "denied");
            return response;
        }
    };
    let model = payload.model.trim().to_ascii_lowercase();
    if model.is_empty() {
        return AgentError::BadRequest("model cannot be empty".to_string()).into_response();
    }
    if let Err(err) = save_conversation_model(&state.config.models_file_path(), &safe_id, &model) {
        return AgentError::ProviderFailure(format!("failed to save model: {err}")).into_response();
    }
    record_audit(&state, &device_id, "session_set_model", &model);
    Json(serde_json::json!({
        "ok": true,
        "session_id": safe_id,
        "model": model,
    }))
    .into_response()
}

async fn patch_session_annotations_handler(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(payload): Json<AnnotationsPatchPayload>,
) -> Response {
    let device_id = extract_device_id(&headers);
    let safe_id = match require_writable_session(&state, &id).await {
        Ok(session) => session.id,
        Err(response) => {
            record_audit(&state, &device_id, "session_patch_annotations", "denied");
            return response;
        }
    };
    if payload.title.is_none() && payload.pinned.is_none() && payload.archived.is_none() {
        return AgentError::BadRequest("missing annotation field".to_string()).into_response();
    }
    if let Err(err) = state
        .agent_provider
        .update_annotations(
            &safe_id,
            payload.title.as_deref(),
            payload.pinned,
            payload.archived,
        )
        .await
    {
        return err.into_response();
    }
    let saved = match save_session_annotation(
        &state.config.annotations_file_path(),
        &safe_id,
        payload.title.as_deref(),
        payload.pinned,
        payload.archived,
    ) {
        Ok(v) => v,
        Err(err) => {
            return AgentError::ProviderFailure(format!("failed to save annotations: {err}"))
                .into_response();
        }
    };
    record_audit(&state, &device_id, "session_patch_annotations", "allowed");
    Json(serde_json::json!({
        "ok": true,
        "session_id": safe_id,
        "title": saved.title,
        "pinned": saved.pinned,
        "archived": saved.archived,
    }))
    .into_response()
}

async fn fork_session_handler(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    body: axum::body::Bytes,
) -> Response {
    let device_id = extract_device_id(&headers);
    let safe_id = match require_writable_session(&state, &id).await {
        Ok(session) => session.id,
        Err(response) => {
            record_audit(&state, &device_id, "session_fork", "denied");
            return response;
        }
    };
    let payload: ForkSessionPayload = if body.is_empty() {
        ForkSessionPayload::default()
    } else {
        serde_json::from_slice(&body).unwrap_or_default()
    };
    match state
        .agent_provider
        .fork_session(&safe_id, payload.title.as_deref())
        .await
    {
        Ok(new_id) => {
            if let Some(title) = payload.title.as_deref() {
                let _ = save_session_annotation(
                    &state.config.annotations_file_path(),
                    &new_id,
                    Some(title),
                    None,
                    None,
                );
            }
            record_audit(&state, &device_id, "session_fork", "allowed");
            Json(serde_json::json!({
                "ok": true,
                "source_session_id": safe_id,
                "new_session_id": new_id,
            }))
            .into_response()
        }
        Err(err) => {
            record_audit(&state, &device_id, "session_fork", "error");
            err.into_response()
        }
    }
}

async fn list_artifacts_handler(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Response {
    let session = match require_visible_session(&state, &id).await {
        Ok(session) if session.provider == "antigravity" => session,
        Ok(session) => {
            return Json(serde_json::json!({
                "session_id": session.id,
                "artifacts": [],
            }))
            .into_response();
        }
        Err(response) => return response,
    };
    match list_session_artifacts(&default_antigravity_brain_dir(), &session.id) {
        Ok(artifacts) => Json(serde_json::json!({
            "session_id": session.id,
            "artifacts": artifacts,
        }))
        .into_response(),
        Err(err) => err.into_response(),
    }
}

async fn read_artifact_handler(
    State(state): State<Arc<AppState>>,
    Path((id, name)): Path<(String, String)>,
) -> Response {
    let session = match require_visible_session(&state, &id).await {
        Ok(session) if session.provider == "antigravity" => session,
        Ok(_) => return StatusCode::FORBIDDEN.into_response(),
        Err(response) => return response,
    };
    match read_session_artifact(&default_antigravity_brain_dir(), &session.id, &name) {
        Ok(detail) => Json(detail).into_response(),
        Err(err) => err.into_response(),
    }
}

async fn read_artifact_image_handler(
    State(state): State<Arc<AppState>>,
    Path((id, name)): Path<(String, String)>,
) -> Response {
    let session = match require_visible_session(&state, &id).await {
        Ok(session) if session.provider == "antigravity" => session,
        Ok(_) => return StatusCode::FORBIDDEN.into_response(),
        Err(response) => return response,
    };
    let path =
        match read_session_artifact_image(&default_antigravity_brain_dir(), &session.id, &name) {
            Ok(p) => p,
            Err(err) => return err.into_response(),
        };
    let bytes = match std::fs::read(&path) {
        Ok(b) => b,
        Err(err) => {
            return AgentError::ProviderFailure(format!("failed to read artifact image: {err}"))
                .into_response();
        }
    };
    let content_type = match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("heic") => "image/heic",
        Some("heif") => "image/heif",
        Some("gif") => "image/gif",
        _ => "application/octet-stream",
    };
    (
        StatusCode::OK,
        [(axum::http::header::CONTENT_TYPE, content_type)],
        bytes,
    )
        .into_response()
}

async fn upload_attachment_handler(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    mut multipart: Multipart,
) -> Response {
    let device_id = extract_device_id(&headers);
    let session = match require_writable_session(&state, &id).await {
        Ok(session) => session,
        Err(response) => {
            record_audit(&state, &device_id, "session_attachment_upload", "denied");
            return response;
        }
    };
    let mut picked: Option<(String, Vec<u8>)> = None;

    while let Ok(Some(field)) = multipart.next_field().await {
        let name = field.name().unwrap_or("").to_string();
        let filename = field
            .file_name()
            .map(ToString::to_string)
            .unwrap_or_else(|| "upload.bin".to_string());
        if name == "file" || picked.is_none() {
            match field.bytes().await {
                Ok(data) if !data.is_empty() => {
                    picked = Some((filename, data.to_vec()));
                    if name == "file" {
                        break;
                    }
                }
                Ok(_) => {}
                Err(err) => {
                    return AgentError::BadRequest(format!("invalid multipart payload: {err}"))
                        .into_response();
                }
            }
        }
    }

    let Some((filename, bytes)) = picked else {
        return AgentError::BadRequest("missing file field in multipart body".to_string())
            .into_response();
    };

    match save_session_attachment(
        &state.config.attachments_dir(),
        &session.id,
        &filename,
        &bytes,
    ) {
        Ok(saved) => {
            record_audit(&state, &device_id, "session_attachment_upload", "allowed");
            (StatusCode::CREATED, Json(saved)).into_response()
        }
        Err(err) => {
            record_audit(&state, &device_id, "session_attachment_upload", "denied");
            err.into_response()
        }
    }
}

async fn get_attachment_handler(
    State(state): State<Arc<AppState>>,
    Path((id, name)): Path<(String, String)>,
) -> Response {
    let session = match require_visible_session(&state, &id).await {
        Ok(session) => session,
        Err(response) => return response,
    };
    let path = match read_session_attachment(&state.config.attachments_dir(), &session.id, &name) {
        Ok(p) => p,
        Err(err) => return err.into_response(),
    };

    let bytes = match std::fs::read(&path) {
        Ok(b) => b,
        Err(err) => {
            return AgentError::ProviderFailure(format!("failed to read attachment: {err}"))
                .into_response();
        }
    };

    let content_type = match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("heic") => "image/heic",
        Some("heif") => "image/heif",
        Some("pdf") => "application/pdf",
        Some("json") => "application/json",
        Some("txt" | "log" | "md" | "csv") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    };

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(
            header::CONTENT_SECURITY_POLICY,
            "default-src 'none'; sandbox",
        )
        .header(header::CACHE_CONTROL, "private, no-store")
        .body(Body::from(bytes))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

async fn state_stream_handler(
    State(state): State<Arc<AppState>>,
) -> Sse<impl tokio_stream::Stream<Item = Result<Event, Infallible>>> {
    let rx = state.state_tx.subscribe();
    let stream = BroadcastStream::new(rx).filter_map(|item| match item {
        Ok(event) => match Event::default().event("state").json_data(event) {
            Ok(sse_event) => Some(Ok(sse_event)),
            Err(_) => None,
        },
        Err(_) => None,
    });

    Sse::new(stream).keep_alive(
        KeepAlive::new()
            .interval(Duration::from_secs(15))
            .text("keep-alive"),
    )
}
