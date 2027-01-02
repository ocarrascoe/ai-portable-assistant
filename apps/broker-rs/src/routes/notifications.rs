use std::env;
use std::net::UdpSocket;
use std::path::Path;
use std::process::Command;
use std::sync::Arc;
use std::time::{Instant, UNIX_EPOCH};

use axum::Json;
use axum::Router;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use serde::{Deserialize, Serialize};

use crate::AppState;
use crate::notification_history::NotificationDispatch;
use crate::notifications::{NotificationKind, send_ntfy_notification};
use crate::providers::agent::{AgentSession, SessionStatus};
use crate::routes::agents::{extract_device_id, record_audit};

#[derive(Debug, Deserialize)]
struct HistoryQuery {
    #[serde(default = "default_history_limit")]
    limit: usize,
}

fn default_history_limit() -> usize {
    40
}

#[derive(Debug, Deserialize)]
struct MarkReadPayload {
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    conversation_id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RegisterPushPayload {
    token: String,
    #[serde(default)]
    device_name: Option<String>,
}

#[derive(Debug, Serialize)]
struct TailscaleStatus {
    installed: bool,
    running: bool,
    ip: Option<String>,
    dns_name: Option<String>,
    error: Option<String>,
}

#[derive(Debug, Serialize)]
struct LaunchdStatus {
    label: &'static str,
    installed: bool,
    active: bool,
    pid: Option<u32>,
    state: String,
}

#[derive(Debug, Serialize)]
struct AgentConnStatus {
    provider: String,
    connected: bool,
}

#[derive(Debug, Serialize)]
struct NetworkInfo {
    lan_ip: Option<String>,
    tailscale: TailscaleStatus,
}

#[derive(Debug, Serialize)]
struct DiagnosticsResponse {
    status: &'static str,
    profile: String,
    uptime_seconds: u64,
    network: NetworkInfo,
    launchd: LaunchdStatus,
    agent: AgentConnStatus,
    push: crate::notification_history::PushStatusSnapshot,
}

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/v1/notifications/history", get(history_handler))
        .route("/v1/notifications/history/read", post(mark_read_handler))
        .route("/v1/notifications/register", post(register_token_handler))
        .route("/v1/notifications/status", get(status_handler))
        .route("/v1/notifications/test-push", post(test_push_handler))
        .route("/v1/notifications/tokens", delete(clear_tokens_handler))
        .route("/v1/health/diagnostics", get(diagnostics_handler))
}

async fn history_handler(
    State(state): State<Arc<AppState>>,
    Query(query): Query<HistoryQuery>,
) -> Response {
    let (items, unread_count, total_count) =
        state.notification_store.list_events(query.limit).await;
    Json(serde_json::json!({
        "items": items,
        "unread_count": unread_count,
        "total_count": total_count,
    }))
    .into_response()
}

async fn mark_read_handler(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<MarkReadPayload>,
) -> Response {
    let updated = state
        .notification_store
        .mark_read(payload.id.as_deref(), payload.conversation_id.as_deref())
        .await;
    Json(serde_json::json!({
        "status": "ok",
        "updated": updated,
    }))
    .into_response()
}

async fn register_token_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(payload): Json<RegisterPushPayload>,
) -> Response {
    let device_id = extract_device_id(&headers);
    match state
        .notification_store
        .register_push_token(&payload.token, payload.device_name.as_deref())
        .await
    {
        Ok(count) => {
            record_audit(&state, &device_id, "push_token_register", "allowed");
            Json(serde_json::json!({
                "status": "ok",
                "registered_tokens": count,
            }))
            .into_response()
        }
        Err(err) => err.into_response(),
    }
}

async fn status_handler(State(state): State<Arc<AppState>>) -> Response {
    let ntfy_configured = state
        .config
        .ntfy_topic
        .as_deref()
        .is_some_and(|t| !t.trim().is_empty());
    let snap = state
        .notification_store
        .status_snapshot(ntfy_configured)
        .await;
    Json(snap).into_response()
}

async fn clear_tokens_handler(State(state): State<Arc<AppState>>) -> Response {
    let cleared = state.notification_store.clear_push_tokens().await;
    Json(serde_json::json!({
        "status": "ok",
        "cleared": cleared,
    }))
    .into_response()
}

async fn test_push_handler(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Response {
    let device_id = extract_device_id(&headers);
    let client = reqwest::Client::new();
    let ntfy_configured = state
        .config
        .ntfy_topic
        .as_deref()
        .is_some_and(|t| !t.trim().is_empty());

    let expo_recipients = state
        .notification_store
        .dispatch_notification(
            &client,
            &state.config,
            NotificationDispatch {
                conversation_id: "test",
                title: "Prueba remota AIPA",
                workspace: "Sistema",
                raw_detail: "Sistema de notificaciones en tiempo real activo.",
                kind: NotificationKind::Completion,
            },
        )
        .await;

    let mut ntfy_sent = false;
    let mut ntfy_error: Option<String> = None;
    if ntfy_configured {
        let probe_session = AgentSession {
            id: "test".to_string(),
            title: "Prueba remota AIPA".to_string(),
            workspace: std::path::PathBuf::from("Sistema"),
            status: SessionStatus::Idle,
            provider: state.config.agent_provider.clone(),
            pending_interactions: Vec::new(),
            updated_at: chrono::Utc::now().to_rfc3339(),
            is_subagent: false,
            parent_session_id: None,
            step_count: 0,
            model: None,
            preview: None,
            pinned: false,
            archived: false,
            read_only: false,
            automation_name: None,
        };
        match send_ntfy_notification(
            &client,
            &state.config,
            &probe_session,
            NotificationKind::Completion,
            "Sistema de notificaciones en tiempo real activo.",
        )
        .await
        {
            Ok(()) => {
                ntfy_sent = true;
            }
            Err(err) => {
                ntfy_error = Some(err.to_string());
            }
        }
    }

    let recipients = expo_recipients + usize::from(ntfy_sent);
    record_audit(&state, &device_id, "push_test", "dispatched");
    (
        StatusCode::OK,
        Json(serde_json::json!({
            "status": "dispatched",
            "recipients": recipients,
            "ntfy_sent": ntfy_sent,
            "ntfy_error": ntfy_error,
        })),
    )
        .into_response()
}

async fn diagnostics_handler(State(state): State<Arc<AppState>>) -> Response {
    let ntfy_configured = state
        .config
        .ntfy_topic
        .as_deref()
        .is_some_and(|t| !t.trim().is_empty());
    let push = state
        .notification_store
        .status_snapshot(ntfy_configured)
        .await;
    let connected = state.agent_provider.health_check().await.unwrap_or(false);
    let uptime_seconds = Instant::now()
        .checked_duration_since(state.started_at)
        .map_or(0, |d| d.as_secs());

    let lan_ip = resolve_lan_ip();
    let mut tailscale = resolve_tailscale_status();
    let mut launchd = resolve_launchd_status();
    if state.config.profile.is_enterprise_safe() {
        if tailscale.error.is_some() {
            tailscale.error = Some("Tailscale unavailable".to_string());
        }
        launchd.pid = None;
    }

    Json(DiagnosticsResponse {
        status: "ok",
        profile: state.config.profile.as_str().to_string(),
        uptime_seconds,
        network: NetworkInfo { lan_ip, tailscale },
        launchd,
        agent: AgentConnStatus {
            provider: state.config.enabled_agent_ids().join(","),
            connected,
        },
        push,
    })
    .into_response()
}

fn resolve_lan_ip() -> Option<String> {
    let sock = UdpSocket::bind("0.0.0.0:0").ok()?;
    sock.connect("192.168.0.1:80").ok()?;
    Some(sock.local_addr().ok()?.ip().to_string())
}

fn resolve_tailscale_status() -> TailscaleStatus {
    let candidates = [
        "/opt/homebrew/bin/tailscale",
        "/usr/local/bin/tailscale",
        "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
    ];
    let Some(bin) = candidates.iter().find(|p| Path::new(p).exists()) else {
        return TailscaleStatus {
            installed: false,
            running: false,
            ip: None,
            dns_name: None,
            error: Some("Tailscale CLI no encontrado".to_string()),
        };
    };

    let Ok(out) = Command::new(bin)
        .args(["status", "--self", "--json"])
        .output()
    else {
        return TailscaleStatus {
            installed: true,
            running: false,
            ip: None,
            dns_name: None,
            error: Some("No se pudo consultar tailscale".to_string()),
        };
    };

    if !out.status.success() {
        return TailscaleStatus {
            installed: true,
            running: false,
            ip: None,
            dns_name: None,
            error: Some(String::from_utf8_lossy(&out.stderr).trim().to_string()),
        };
    }

    let Ok(parsed) = serde_json::from_slice::<serde_json::Value>(&out.stdout) else {
        return TailscaleStatus {
            installed: true,
            running: false,
            ip: None,
            dns_name: None,
            error: Some("Salida Tailscale invalida".to_string()),
        };
    };

    let ip = parsed
        .get("TailscaleIPs")
        .and_then(|v| v.as_array())
        .and_then(|arr| {
            arr.iter()
                .filter_map(|i| i.as_str())
                .find(|s| s.contains('.'))
        })
        .map(ToString::to_string);
    let dns_name = parsed
        .get("Self")
        .and_then(|s| s.get("DNSName"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim_end_matches('.').to_string())
        .filter(|s| !s.is_empty());
    let running = parsed.get("BackendState").and_then(|v| v.as_str()) == Some("Running");

    TailscaleStatus {
        installed: true,
        running,
        ip,
        dns_name,
        error: None,
    }
}

fn resolve_launchd_status() -> LaunchdStatus {
    const LABEL: &str = "dev.aipa.broker";
    let home = env::var_os("HOME").unwrap_or_default();
    let plist = Path::new(&home)
        .join("Library")
        .join("LaunchAgents")
        .join(format!("{LABEL}.plist"));
    let installed = plist.is_file();
    if !installed {
        return LaunchdStatus {
            label: LABEL,
            installed: false,
            active: false,
            pid: None,
            state: "not_installed".to_string(),
        };
    }

    let _ = UNIX_EPOCH;
    let uid = current_uid();
    let target = format!("gui/{uid}/{LABEL}");
    let Ok(out) = Command::new("/bin/launchctl")
        .args(["print", &target])
        .output()
    else {
        return LaunchdStatus {
            label: LABEL,
            installed,
            active: false,
            pid: None,
            state: "unknown".to_string(),
        };
    };

    if !out.status.success() {
        return LaunchdStatus {
            label: LABEL,
            installed,
            active: false,
            pid: None,
            state: "stopped".to_string(),
        };
    }

    let stdout = String::from_utf8_lossy(&out.stdout);
    let pid = stdout.lines().find_map(|line| {
        let trimmed = line.trim();
        trimmed
            .strip_prefix("pid = ")
            .and_then(|v| v.trim().parse::<u32>().ok())
    });
    let active = pid.is_some() || stdout.contains("state = running");
    LaunchdStatus {
        label: LABEL,
        installed,
        active,
        pid,
        state: if active {
            "running".to_string()
        } else {
            "loaded".to_string()
        },
    }
}

#[cfg(unix)]
fn current_uid() -> u32 {
    Command::new("/usr/bin/id")
        .arg("-u")
        .output()
        .ok()
        .and_then(|o| {
            String::from_utf8_lossy(&o.stdout)
                .trim()
                .parse::<u32>()
                .ok()
        })
        .unwrap_or(501)
}

#[cfg(not(unix))]
fn current_uid() -> u32 {
    0
}
