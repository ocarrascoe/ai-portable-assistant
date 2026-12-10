use std::path::PathBuf;
use std::sync::Arc;

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};

use crate::AppState;
use crate::providers::agent::CreateSessionRequest;
use crate::providers::tracker::{TrackerItem, validate_tracker_item_id};
use crate::routes::agents::{
    emit_state_event, extract_device_id, record_audit, resolve_agent_workspace,
};
use crate::security::{SecurityError, resolve_safe_workspace};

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
}

#[derive(Debug, Deserialize)]
struct TransitionPayload {
    status: String,
}

#[derive(Debug, Serialize)]
struct TransitionResponse {
    item: TrackerItem,
}

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/v1/trackers/items", get(list_items_handler))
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
    match state.tracker_provider.list_items().await {
        Ok(items) => Json(TrackerItemsResponse {
            provider: state.tracker_provider.provider_id(),
            items,
        })
        .into_response(),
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

    let safe_workspace = if let Some(raw_ws) = payload.workspace.as_ref() {
        match resolve_safe_workspace(&state.config.allowed_workspaces, raw_ws) {
            Ok(path) => Some(path),
            Err(err) => {
                record_audit(&state, &device_id, "workspace_access", "denied");
                return err.into_response();
            }
        }
    } else if session_id.is_none() {
        let Some(default_ws) = state.config.allowed_workspaces.first() else {
            record_audit(&state, &device_id, "workspace_access", "denied");
            return SecurityError::NoAllowedWorkspaces.into_response();
        };
        match resolve_safe_workspace(&state.config.allowed_workspaces, default_ws) {
            Ok(path) => Some(path),
            Err(err) => {
                record_audit(&state, &device_id, "workspace_access", "denied");
                return err.into_response();
            }
        }
    } else {
        None
    };

    let prompt = match state.tracker_provider.build_dispatch_prompt(&id).await {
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

    if let Some(sid) = session_id {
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
        let requested_ws = safe_workspace.unwrap_or_default();
        let (agent, workspace) =
            match resolve_agent_workspace(&state, payload.agent.as_deref(), &requested_ws) {
                Ok(resolved) => resolved,
                Err(response) => {
                    record_audit(&state, &device_id, "workspace_access", "denied");
                    return response;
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
