use std::path::PathBuf;
use std::sync::Arc;

use axum::body::{Body, Bytes};
use axum::extract::{DefaultBodyLimit, Multipart, Path, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};

use crate::AppState;
use crate::providers::agent::CreateSessionRequest;
use crate::providers::tracker::{
    CreateTrackerItemRequest, DEFAULT_DISPATCH_INSTRUCTION, TrackerItem, validate_tracker_item_id,
};
use crate::routes::agents::{
    emit_state_event, extract_device_id, record_audit, resolve_agent_workspace,
};
use crate::security::SecurityError;
use crate::task_specs::{
    TaskLink, delete_task_attachment, format_spec_context, guess_mime_type, load_task_spec,
    load_task_spec_summary, read_task_attachment_path, save_task_attachment,
    save_task_spec_metadata,
};

#[derive(Debug, Serialize)]
struct TrackerItemsResponse {
    provider: &'static str,
    items: Vec<TrackerItem>,
}

#[derive(Debug, Default, Deserialize)]
struct DispatchPayload {
    #[serde(default)]
    workspace: Option<PathBuf>,
    #[serde(default)]
    session_id: Option<String>,
    /// Agent for a new session (ignored when dispatching into an existing session).
    #[serde(default)]
    agent: Option<String>,
    #[serde(default)]
    action: Option<TrackerAction>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
enum TrackerAction {
    Tests,
    Rethink,
    Breakdown,
}

impl TrackerAction {
    fn instruction(&self) -> &'static str {
        match self {
            Self::Tests => "Run the tests and verify the status of the issue below.",
            Self::Rethink => "Reconsider the approach and propose improvements; do not implement.",
            Self::Breakdown => "Break down the issue into prioritized subtasks; do not implement.",
        }
    }
}

#[derive(Debug, Deserialize)]
struct TransitionPayload {
    status: String,
}

#[derive(Debug, Deserialize)]
struct SaveTaskSpecPayload {
    #[serde(default)]
    notes: String,
    #[serde(default)]
    links: Vec<TaskLink>,
}

#[derive(Debug, Deserialize)]
struct CreateTaskPayload {
    project_prefix: String,
    summary: String,
    #[serde(default)]
    priority: Option<String>,
    #[serde(default)]
    phase: Option<String>,
    #[serde(default)]
    criteria: Option<String>,
    #[serde(default)]
    notes: Option<String>,
    #[serde(default)]
    links: Vec<TaskLink>,
}

#[derive(Debug, Serialize)]
struct TransitionResponse {
    item: TrackerItem,
}

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route(
            "/v1/trackers/items",
            get(list_items_handler).post(create_item_handler),
        )
        .route(
            "/v1/trackers/items/{id}/spec",
            get(get_task_spec_handler).put(save_task_spec_handler),
        )
        .route(
            "/v1/trackers/items/{id}/attachments",
            post(upload_task_attachment_handler).layer(DefaultBodyLimit::max(25 * 1024 * 1024)),
        )
        .route(
            "/v1/trackers/items/{id}/attachments/{name}",
            get(get_task_attachment_handler).delete(delete_task_attachment_handler),
        )
        .route(
            "/v1/trackers/items/{id}/dispatch",
            post(dispatch_item_handler),
        )
        .route(
            "/v1/trackers/items/{id}/transition",
            post(transition_item_handler),
        )
}

async fn list_items_handler(State(state): State<Arc<AppState>>) -> Response {
    let specs_dir = state.config.task_specs_dir();
    match state.tracker_provider.list_items().await {
        Ok(mut items) => {
            for item in &mut items {
                let s = load_task_spec_summary(&specs_dir, &item.id);
                item.has_notes = s.has_notes;
                item.link_count = s.link_count;
                item.attachment_count = s.attachment_count;
            }
            Json(TrackerItemsResponse {
                provider: state.tracker_provider.provider_id(),
                items,
            })
            .into_response()
        }
        Err(err) => err.into_response(),
    }
}

async fn create_item_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(payload): Json<CreateTaskPayload>,
) -> Response {
    let device_id = extract_device_id(&headers);
    let created = match state
        .tracker_provider
        .create_item(CreateTrackerItemRequest {
            project_prefix: payload.project_prefix,
            summary: payload.summary,
            priority: payload.priority,
            phase: payload.phase,
            criteria: payload.criteria,
        })
        .await
    {
        Ok(item) => item,
        Err(err) => {
            record_audit(&state, &device_id, "tracker_create", "error");
            return err.into_response();
        }
    };

    let mut item = created;
    let notes = payload.notes.unwrap_or_default();
    if !notes.trim().is_empty() || !payload.links.is_empty() {
        match save_task_spec_metadata(&state.config.task_specs_dir(), &item.id, notes, payload.links)
        {
            Ok(spec) => {
                item.has_notes = !spec.notes.trim().is_empty();
                item.link_count = spec.links.len();
                item.attachment_count = spec.attachments.len();
            }
            Err(err) => return err.into_response(),
        }
    }
    record_audit(&state, &device_id, &format!("tracker_create:{}", item.id), "created");
    (StatusCode::CREATED, Json(TransitionResponse { item })).into_response()
}

async fn get_task_spec_handler(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Response {
    if let Err(err) = validate_tracker_item_id(&id) {
        return err.into_response();
    }
    let spec = load_task_spec(&state.config.task_specs_dir(), &id);
    Json(spec).into_response()
}

async fn save_task_spec_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(payload): Json<SaveTaskSpecPayload>,
) -> Response {
    let device_id = extract_device_id(&headers);
    if let Err(err) = validate_tracker_item_id(&id) {
        return err.into_response();
    }
    match save_task_spec_metadata(
        &state.config.task_specs_dir(),
        &id,
        payload.notes,
        payload.links,
    ) {
        Ok(spec) => {
            record_audit(&state, &device_id, &format!("tracker_spec_save:{id}"), "saved");
            Json(spec).into_response()
        }
        Err(err) => err.into_response(),
    }
}

async fn upload_task_attachment_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    mut multipart: Multipart,
) -> Response {
    let device_id = extract_device_id(&headers);
    if let Err(err) = validate_tracker_item_id(&id) {
        return err.into_response();
    }
    let mut picked: Option<(String, Vec<u8>)> = None;
    while let Ok(Some(field)) = multipart.next_field().await {
        let name = field.name().unwrap_or("").to_string();
        let filename = field
            .file_name()
            .map(ToString::to_string)
            .unwrap_or_else(|| "attachment.bin".to_string());
        if name == "file" || picked.is_none() {
            if let Ok(data) = field.bytes().await
                && !data.is_empty()
            {
                picked = Some((filename, data.to_vec()));
                if name == "file" {
                    break;
                }
            }
        }
    }
    let Some((filename, bytes)) = picked else {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "bad_request", "message": "missing file field" })),
        )
            .into_response();
    };
    match save_task_attachment(&state.config.task_specs_dir(), &id, &filename, &bytes) {
        Ok(att) => {
            record_audit(&state, &device_id, &format!("tracker_att_upload:{id}"), "saved");
            (StatusCode::CREATED, Json(att)).into_response()
        }
        Err(err) => err.into_response(),
    }
}

async fn get_task_attachment_handler(
    State(state): State<Arc<AppState>>,
    Path((id, name)): Path<(String, String)>,
) -> Response {
    let path = match read_task_attachment_path(&state.config.task_specs_dir(), &id, &name) {
        Ok(p) => p,
        Err(err) => return err.into_response(),
    };
    let bytes = match std::fs::read(&path) {
        Ok(b) => b,
        Err(err) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": "io_error", "message": err.to_string() })),
            )
                .into_response();
        }
    };
    let content_type = guess_mime_type(&name);
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::CACHE_CONTROL, "private, no-store")
        .body(Body::from(bytes))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

async fn delete_task_attachment_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path((id, name)): Path<(String, String)>,
) -> Response {
    let device_id = extract_device_id(&headers);
    match delete_task_attachment(&state.config.task_specs_dir(), &id, &name) {
        Ok(spec) => {
            record_audit(&state, &device_id, &format!("tracker_att_delete:{id}"), "deleted");
            Json(spec).into_response()
        }
        Err(err) => err.into_response(),
    }
}

async fn dispatch_item_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    body: Bytes,
) -> Response {
    let device_id = extract_device_id(&headers);
    if let Err(err) = validate_tracker_item_id(&id) {
        record_audit(&state, &device_id, "tracker_dispatch", "invalid_id");
        return err.into_response();
    }
    let payload: DispatchPayload = if body.is_empty() {
        DispatchPayload::default()
    } else {
        match serde_json::from_slice(&body) {
            Ok(parsed) => parsed,
            Err(err) => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(serde_json::json!({
                        "error": "bad_request",
                        "message": format!("invalid dispatch JSON payload: {err}"),
                    })),
                )
                    .into_response();
            }
        }
    };

    let session_id = payload
        .session_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);

    let target_session = if let Some(sid) = session_id.as_deref() {
        match super::agents::require_writable_session(&state, sid).await {
            Ok(session) => Some(session),
            Err(response) => {
                record_audit(&state, &device_id, "tracker_dispatch", "denied");
                return response;
            }
        }
    } else {
        None
    };

    let target_agent = if let Some(session) = target_session.as_ref() {
        crate::config::normalize_agent_id(&session.provider)
    } else if let Some(raw) = payload.agent.as_deref() {
        match crate::config::normalize_agent_id(raw)
            .filter(|agent| state.config.is_agent_enabled(agent))
        {
            Some(agent) => Some(agent),
            None => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(serde_json::json!({
                        "error": "bad_request",
                        "message": format!("agent '{raw}' is not enabled on this broker"),
                    })),
                )
                    .into_response();
            }
        }
    } else {
        Some(state.config.default_agent_id())
    };
    if target_agent != Some(state.config.default_agent_id()) {
        record_audit(&state, &device_id, "tracker_dispatch", "agent_scope_denied");
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({
                "error": "forbidden",
                "message": "tracker items may only be dispatched to the broker's configured default agent",
            })),
        )
            .into_response();
    }

    let new_session_target = if target_session.is_none() {
        let Some(default_ws) = state
            .config
            .agent_workspace_allowlist(state.config.default_agent_id())
            .and_then(|roots| roots.first())
            .or_else(|| state.config.allowed_workspaces.first())
        else {
            record_audit(&state, &device_id, "workspace_access", "denied");
            return SecurityError::NoAllowedWorkspaces.into_response();
        };
        let requested_ws = payload.workspace.as_ref().unwrap_or(default_ws);
        match resolve_agent_workspace(&state, Some(state.config.default_agent_id()), requested_ws) {
            Ok(resolved) => Some(resolved),
            Err(response) => {
                record_audit(&state, &device_id, "workspace_access", "denied");
                return response;
            }
        }
    } else {
        None
    };

    let mut prompt = match state.tracker_provider.build_dispatch_prompt(&id).await {
        Ok(prompt) => prompt,
        Err(err) => {
            record_audit(
                &state,
                &device_id,
                &format!("tracker_dispatch:{id}"),
                "error",
            );
            return err.into_response();
        }
    };
    if let Some(action) = payload.action {
        let Some(untrusted_issue) = prompt.strip_prefix(DEFAULT_DISPATCH_INSTRUCTION) else {
            record_audit(&state, &device_id, "tracker_dispatch", "unsupported_prompt");
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                "Tracker does not support secure quick-action prompts",
            )
                .into_response();
        };
        prompt = format!("{}\n{}", action.instruction(), untrusted_issue);
    }
    let spec_ctx = format_spec_context(&load_task_spec(&state.config.task_specs_dir(), &id));
    if !spec_ctx.is_empty() {
        prompt.push_str("\n\n");
        prompt.push_str(&spec_ctx);
    }

    if let Some(session) = target_session {
        let sid = session.id;
        match state.agent_provider.send_message(&sid, prompt).await {
            Ok(mut res) => {
                state
                    .approval_authority
                    .enrich_session_challenges(&mut res.session)
                    .await;
                emit_state_event(&state, "session_updated", &res.session, "Task dispatched");
                record_audit(
                    &state,
                    &device_id,
                    &format!("tracker_dispatch:{id}"),
                    "dispatched",
                );
                Json(serde_json::json!({
                    "item_id": id,
                    "session": res.session,
                    "reply": res.reply,
                }))
                .into_response()
            }
            Err(err) => {
                record_audit(
                    &state,
                    &device_id,
                    &format!("tracker_dispatch:{id}"),
                    "error",
                );
                err.into_response()
            }
        }
    } else {
        let (agent, workspace) = match new_session_target {
            Some(target) => target,
            None => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(serde_json::json!({
                        "error": "bad_request",
                        "message": "a new tracker session requires a workspace",
                    })),
                )
                    .into_response();
            }
        };
        let req = CreateSessionRequest {
            workspace,
            title: Some(format!("Task {id}")),
            initial_prompt: Some(prompt),
            model: None,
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
                emit_state_event(&state, "session_updated", &session, "Task dispatched");
                record_audit(
                    &state,
                    &device_id,
                    &format!("tracker_dispatch:{id}"),
                    "dispatched",
                );
                Json(serde_json::json!({
                    "item_id": id,
                    "session": session,
                }))
                .into_response()
            }
            Err(err) => {
                record_audit(
                    &state,
                    &device_id,
                    &format!("tracker_dispatch:{id}"),
                    "error",
                );
                err.into_response()
            }
        }
    }
}

async fn transition_item_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(payload): Json<TransitionPayload>,
) -> Response {
    let device_id = extract_device_id(&headers);
    if let Err(err) = validate_tracker_item_id(&id) {
        record_audit(&state, &device_id, "tracker_transition", "invalid_id");
        return err.into_response();
    }
    let action = format!("tracker_transition:{id}");

    match state
        .tracker_provider
        .transition_item(&id, &payload.status)
        .await
    {
        Ok(item) => {
            record_audit(&state, &device_id, &action, &item.status);
            Json(TransitionResponse { item }).into_response()
        }
        Err(err) => {
            record_audit(&state, &device_id, &action, "error");
            err.into_response()
        }
    }
}
