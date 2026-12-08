use std::collections::{HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::Write as _;
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::sync::RwLock;
use uuid::Uuid;

use crate::config::{BrokerConfig, SecurityProfile};
use crate::notifications::{NotificationKind, format_notification_message, redact_sensitive_text};
use crate::providers::agent::AgentError;

const MAX_HISTORY_ITEMS: usize = 80;
const EXPO_PUSH_URL: &str = "https://exp.host/--/api/v2/push/send";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotificationHistoryEntry {
    pub id: String,
    pub conversation_id: String,
    pub title: String,
    pub workspace: String,
    pub kind: String,
    pub summary: String,
    pub created_at: String,
    pub read: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PushStatusSnapshot {
    pub token_count: usize,
    pub tokens_preview: Vec<String>,
    pub ntfy_configured: bool,
    pub last_error: Option<String>,
    pub last_ok_at: Option<String>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct PersistedHistory {
    items: Vec<NotificationHistoryEntry>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct PersistedTokens {
    tokens: HashMap<String, String>,
}

#[derive(Debug, Default)]
struct InnerState {
    items: Vec<NotificationHistoryEntry>,
    tokens: HashMap<String, String>,
    last_error: Option<String>,
    last_ok_at: Option<String>,
}

pub struct NotificationCenterStore {
    history_path: PathBuf,
    tokens_path: PathBuf,
    inner: RwLock<InnerState>,
}

impl std::fmt::Debug for NotificationCenterStore {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("NotificationCenterStore")
            .field("history_path", &self.history_path)
            .field("tokens_path", &self.tokens_path)
            .finish()
    }
}

pub struct NotificationDispatch<'a> {
    pub conversation_id: &'a str,
    pub title: &'a str,
    pub workspace: &'a str,
    pub raw_detail: &'a str,
    pub kind: NotificationKind,
}

impl NotificationCenterStore {
    #[must_use]
    pub fn new(state_dir: &Path) -> Self {
        let history_path = state_dir.join("notification_history.json");
        let tokens_path = state_dir.join("push_tokens.json");

        let items = load_json_file::<PersistedHistory>(&history_path)
            .map(|p| {
                let len = p.items.len();
                let start = len.saturating_sub(MAX_HISTORY_ITEMS);
                p.items[start..].to_vec()
            })
            .unwrap_or_default();

        let tokens = load_json_file::<PersistedTokens>(&tokens_path)
            .map(|p| p.tokens)
            .unwrap_or_default();

        Self {
            history_path,
            tokens_path,
            inner: RwLock::new(InnerState {
                items,
                tokens,
                last_error: None,
                last_ok_at: None,
            }),
        }
    }

    pub async fn record_event(
        &self,
        conversation_id: &str,
        title: &str,
        workspace: &str,
        summary: &str,
        kind: &str,
    ) -> Option<NotificationHistoryEntry> {
        let clean_cid = conversation_id.trim();
        if clean_cid.is_empty() || clean_cid == "test" {
            return None;
        }
        let clean_summary = summary.trim().chars().take(280).collect::<String>();
        let clean_title = title.trim().chars().take(120).collect::<String>();
        let clean_ws = workspace.trim().chars().take(80).collect::<String>();

        let mut guard = self.inner.write().await;
        if let Some(last) = guard.items.last_mut()
            && last.conversation_id == clean_cid
            && last.kind == kind
            && last.summary == clean_summary
        {
            last.created_at = Utc::now().to_rfc3339();
            last.read = false;
            let entry = last.clone();
            let _ = save_json_file(
                &self.history_path,
                &PersistedHistory {
                    items: guard.items.clone(),
                },
            );
            return Some(entry);
        }

        let entry = NotificationHistoryEntry {
            id: Uuid::new_v4().simple().to_string()[..12].to_string(),
            conversation_id: clean_cid.to_string(),
            title: clean_title,
            workspace: clean_ws,
            kind: kind.to_string(),
            summary: clean_summary,
            created_at: Utc::now().to_rfc3339(),
            read: false,
        };
        guard.items.push(entry.clone());
        if guard.items.len() > MAX_HISTORY_ITEMS {
            let drain_count = guard.items.len() - MAX_HISTORY_ITEMS;
            guard.items.drain(0..drain_count);
        }
        let _ = save_json_file(
            &self.history_path,
            &PersistedHistory {
                items: guard.items.clone(),
            },
        );
        Some(entry)
    }

    pub async fn list_events(&self, limit: usize) -> (Vec<NotificationHistoryEntry>, usize, usize) {
        let guard = self.inner.read().await;
        let total = guard.items.len();
        let unread = guard.items.iter().filter(|it| !it.read).count();
        let capped = limit.clamp(1, MAX_HISTORY_ITEMS);
        let items = guard.items.iter().rev().take(capped).cloned().collect();
        (items, unread, total)
    }

    pub async fn mark_read(&self, id: Option<&str>, conversation_id: Option<&str>) -> usize {
        let mut guard = self.inner.write().await;
        let mut changed = 0usize;
        for item in &mut guard.items {
            if item.read {
                continue;
            }
            let matches_target = match (id, conversation_id) {
                (Some(target_id), _) => item.id == target_id,
                (None, Some(target_cid)) => item.conversation_id == target_cid,
                (None, None) => true,
            };
            if matches_target {
                item.read = true;
                changed += 1;
            }
        }
        if changed > 0 {
            let _ = save_json_file(
                &self.history_path,
                &PersistedHistory {
                    items: guard.items.clone(),
                },
            );
        }
        changed
    }

    pub async fn register_push_token(
        &self,
        token: &str,
        device_name: Option<&str>,
    ) -> Result<usize, AgentError> {
        const MAX_PUSH_TOKENS: usize = 32;
        let trimmed = token.trim();
        if trimmed.is_empty() || trimmed.len() > 256 || trimmed.chars().any(char::is_control) {
            return Err(AgentError::BadRequest("invalid push token".to_string()));
        }
        let label: String = device_name
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Mobile")
            .chars()
            .filter(|ch| !ch.is_control())
            .take(48)
            .collect();
        let label = if label.is_empty() {
            "Mobile".to_string()
        } else {
            label
        };
        let mut guard = self.inner.write().await;
        if !guard.tokens.contains_key(trimmed) && guard.tokens.len() >= MAX_PUSH_TOKENS {
            return Err(AgentError::BadRequest(
                "maximum registered push tokens reached".to_string(),
            ));
        }
        guard.tokens.insert(trimmed.to_string(), label);
        let count = guard.tokens.len();
        let _ = save_json_file(
            &self.tokens_path,
            &PersistedTokens {
                tokens: guard.tokens.clone(),
            },
        );
        Ok(count)
    }

    pub async fn clear_push_tokens(&self) -> usize {
        let mut guard = self.inner.write().await;
        let count = guard.tokens.len();
        guard.tokens.clear();
        let _ = save_json_file(
            &self.tokens_path,
            &PersistedTokens {
                tokens: guard.tokens.clone(),
            },
        );
        count
    }

    pub async fn status_snapshot(&self, ntfy_configured: bool) -> PushStatusSnapshot {
        let guard = self.inner.read().await;
        let previews = guard
            .tokens
            .iter()
            .map(|(tok, dev)| {
                let tail: String = tok
                    .chars()
                    .rev()
                    .take(6)
                    .collect::<Vec<_>>()
                    .into_iter()
                    .rev()
                    .collect();
                format!("{dev} (***{tail})")
            })
            .collect();
        PushStatusSnapshot {
            token_count: guard.tokens.len(),
            tokens_preview: previews,
            ntfy_configured,
            last_error: guard.last_error.clone(),
            last_ok_at: guard.last_ok_at.clone(),
        }
    }

    pub async fn dispatch_notification(
        &self,
        client: &reqwest::Client,
        cfg: &BrokerConfig,
        dispatch: NotificationDispatch<'_>,
    ) -> usize {
        let NotificationDispatch {
            conversation_id,
            title,
            workspace,
            raw_detail,
            kind,
        } = dispatch;
        let kind_str = match kind {
            NotificationKind::Completion => "completion",
            NotificationKind::Waiting => "waiting_interaction",
        };
        let sanitized_body = format_notification_message(cfg.profile, title, raw_detail);
        let safe_title = match cfg.profile {
            SecurityProfile::EnterpriseSafe => "AIPA".to_string(),
            SecurityProfile::Personal => redact_sensitive_text(title),
        };
        let safe_ws = match cfg.profile {
            SecurityProfile::EnterpriseSafe => "Workspace".to_string(),
            SecurityProfile::Personal => workspace.to_string(),
        };

        self.record_event(
            conversation_id,
            &safe_title,
            &safe_ws,
            &sanitized_body,
            kind_str,
        )
        .await;

        let tokens: Vec<String> = {
            let guard = self.inner.read().await;
            let unique: HashSet<String> = guard.tokens.keys().cloned().collect();
            unique.into_iter().collect()
        };

        if tokens.is_empty() {
            return 0;
        }

        let payload_data = json!({
            "conversationId": conversation_id,
            "title": safe_title,
            "workspace": safe_ws,
            "kind": kind_str,
        });
        let short_title: String = safe_title.chars().take(48).collect();
        let messages: Vec<_> = tokens
            .iter()
            .map(|tok| {
                json!({
                    "to": tok,
                    "sound": "default",
                    "priority": "high",
                    "title": short_title,
                    "body": sanitized_body,
                    "data": payload_data,
                })
            })
            .collect();

        match client.post(EXPO_PUSH_URL).json(&messages).send().await {
            Ok(resp) if resp.status().is_success() => {
                let mut guard = self.inner.write().await;
                guard.last_error = None;
                guard.last_ok_at = Some(Utc::now().to_rfc3339());
                tokens.len()
            }
            Ok(resp) => {
                let status = resp.status();
                let mut guard = self.inner.write().await;
                guard.last_error = Some(format!("Expo push returned HTTP {status}"));
                0
            }
            Err(err) => {
                let mut guard = self.inner.write().await;
                guard.last_error = Some(format!("Expo push network error: {err}"));
                0
            }
        }
    }
}

fn load_json_file<T: serde::de::DeserializeOwned>(path: &Path) -> Option<T> {
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

fn save_json_file<T: Serialize>(path: &Path, val: &T) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let body = serde_json::to_string_pretty(val).unwrap_or_else(|_| "{}".to_string());
    let mut file = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(path)?;
    file.write_all(body.as_bytes())?;
    #[cfg(unix)]
    fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    Ok(())
}
