use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use tokio::sync::watch;
use tracing::warn;

use crate::AppState;
use crate::notification_history::NotificationDispatch;
use crate::notifications::{NotificationKind, send_ntfy_notification};
use crate::providers::agent::{AgentError, AgentSession, PendingInteraction, SessionStatus};
use crate::routes::agents::emit_state_event;

pub const DEFAULT_WATCHER_INTERVAL: Duration = Duration::from_secs(3);
const COMPLETION_TRANSCRIPT_LIMIT: usize = 4;

#[derive(Debug, Clone, PartialEq, Eq)]
struct TrackedSession {
    status: SessionStatus,
    step_count: u64,
    pending_ids: Vec<String>,
}

/// Stateful tracker used across watcher polls to detect transitions and deduplicate interactions.
#[derive(Debug, Default)]
pub struct WatcherTracker {
    sessions: HashMap<String, TrackedSession>,
    notified_interactions: HashSet<(String, String)>,
}

impl WatcherTracker {
    fn seed_session(&mut self, session: &AgentSession) {
        let pending_ids = collect_pending_ids(session);
        for interaction_id in &pending_ids {
            self.notified_interactions
                .insert((session.id.clone(), interaction_id.clone()));
        }
        self.sessions.insert(
            session.id.clone(),
            TrackedSession {
                status: session.status,
                step_count: session.step_count,
                pending_ids,
            },
        );
    }

    fn clear_resolved_interactions(&mut self, session_id: &str, active_ids: &[String]) {
        self.notified_interactions
            .retain(|(sid, iid)| sid != session_id || active_ids.iter().any(|id| id == iid));
    }

    fn prune_missing_sessions(&mut self, seen_ids: &HashSet<String>) {
        self.sessions.retain(|sid, _| seen_ids.contains(sid));
        self.notified_interactions
            .retain(|(sid, _)| seen_ids.contains(sid));
    }
}

/// Poll the configured `AgentProvider` once, emitting SSE state events and `ntfy` pushes.
///
/// When `is_initial` is true, existing sessions and pending interactions are seeded without
/// emitting push alerts.
pub async fn poll_once(
    state: &AppState,
    client: &reqwest::Client,
    tracker: &mut WatcherTracker,
    is_initial: bool,
) -> Result<(), AgentError> {
    let sessions = state.agent_provider.list_sessions().await?;
    let mut seen_ids = HashSet::with_capacity(sessions.len());

    if is_initial {
        for session in &sessions {
            seen_ids.insert(session.id.clone());
            tracker.seed_session(session);
        }
        tracker.prune_missing_sessions(&seen_ids);
        return Ok(());
    }

    for session in &sessions {
        seen_ids.insert(session.id.clone());
        process_session_update(state, client, tracker, session).await;
    }

    tracker.prune_missing_sessions(&seen_ids);
    Ok(())
}

/// Run the background session watcher loop until `shutdown` signals `true`.
pub async fn run_watcher(
    state: Arc<AppState>,
    poll_interval: Duration,
    mut shutdown: watch::Receiver<bool>,
) {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    let mut tracker = WatcherTracker::default();
    let mut is_initial = true;

    loop {
        if *shutdown.borrow() {
            break;
        }

        match poll_once(&state, &client, &mut tracker, is_initial).await {
            Ok(()) => {
                is_initial = false;
            }
            Err(err) => {
                warn!("watcher poll failed: {err}");
            }
        }

        tokio::select! {
            _ = tokio::time::sleep(poll_interval) => {}
            changed = shutdown.changed() => {
                if changed.is_err() || *shutdown.borrow() {
                    break;
                }
            }
        }
    }
}

async fn process_session_update(
    state: &AppState,
    client: &reqwest::Client,
    tracker: &mut WatcherTracker,
    session: &AgentSession,
) {
    let current_pending_ids = collect_pending_ids(session);
    let previous = tracker.sessions.get(&session.id).cloned();
    let prev_status = previous.as_ref().map(|entry| entry.status);
    let changed = previous.as_ref().is_none_or(|entry| {
        entry.status != session.status
            || entry.step_count != session.step_count
            || entry.pending_ids != current_pending_ids
    });

    let mut completion_detail: Option<String> = None;
    if prev_status == Some(SessionStatus::Running) && session.status == SessionStatus::Idle {
        let detail = fetch_completion_detail(state, &session.id).await;
        let ws_name = session
            .workspace
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("Workspace");
        state
            .notification_store
            .dispatch_notification(
                client,
                &state.config,
                NotificationDispatch {
                    conversation_id: &session.id,
                    title: &session.title,
                    workspace: ws_name,
                    raw_detail: &detail,
                    kind: NotificationKind::Completion,
                },
            )
            .await;
        if let Err(err) = send_ntfy_notification(
            client,
            &state.config,
            session,
            NotificationKind::Completion,
            &detail,
        )
        .await
        {
            warn!("failed to send ntfy completion notification: {err}");
        }
        completion_detail = Some(detail);
    }

    tracker.clear_resolved_interactions(&session.id, &current_pending_ids);

    for interaction in &session.pending_interactions {
        let key = (session.id.clone(), interaction.id.clone());
        if tracker.notified_interactions.contains(&key) {
            continue;
        }

        let detail = format_interaction_detail(interaction);
        let ws_name = session
            .workspace
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("Workspace");
        state
            .notification_store
            .dispatch_notification(
                client,
                &state.config,
                NotificationDispatch {
                    conversation_id: &session.id,
                    title: &session.title,
                    workspace: ws_name,
                    raw_detail: &detail,
                    kind: NotificationKind::Waiting,
                },
            )
            .await;
        if let Err(err) = send_ntfy_notification(
            client,
            &state.config,
            session,
            NotificationKind::Waiting,
            &detail,
        )
        .await
        {
            warn!("failed to send ntfy waiting notification: {err}");
        }
        tracker.notified_interactions.insert(key);
    }

    if changed {
        let (event_type, detail) = if let Some(ref msg) = completion_detail {
            ("session_completed", msg.as_str())
        } else if let Some(first) = session.pending_interactions.first() {
            ("interaction_pending", first.title.as_str())
        } else {
            ("session_updated", session.status.as_str())
        };
        emit_state_event(state, event_type, session, detail);
    }

    tracker.sessions.insert(
        session.id.clone(),
        TrackedSession {
            status: session.status,
            step_count: session.step_count,
            pending_ids: current_pending_ids,
        },
    );
}

async fn fetch_completion_detail(state: &AppState, session_id: &str) -> String {
    match state
        .agent_provider
        .get_transcript(session_id, Some(COMPLETION_TRANSCRIPT_LIMIT))
        .await
    {
        Ok(messages) => messages
            .iter()
            .rev()
            .find(|msg| !msg.role.eq_ignore_ascii_case("user") && !msg.content.trim().is_empty())
            .map(|msg| msg.content.clone())
            .unwrap_or_else(|| "Task completed".to_string()),
        Err(err) => {
            warn!("failed to fetch transcript for completion detail on {session_id}: {err}");
            "Task completed".to_string()
        }
    }
}

fn collect_pending_ids(session: &AgentSession) -> Vec<String> {
    session
        .pending_interactions
        .iter()
        .map(|item| item.id.clone())
        .collect()
}

fn format_interaction_detail(interaction: &PendingInteraction) -> String {
    match interaction
        .command
        .as_deref()
        .map(str::trim)
        .filter(|cmd| !cmd.is_empty())
    {
        Some(cmd) => format!("{}: {cmd}", interaction.title),
        None => interaction.title.clone(),
    }
}
