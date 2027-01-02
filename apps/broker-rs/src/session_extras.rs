use std::collections::HashMap;
use std::env;
use std::fs::{self, File, OpenOptions};
use std::io::{Read as _, Seek as _, SeekFrom, Write as _};
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
use std::path::{Component, Path, PathBuf};
use std::process::Command;

use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::providers::agent::{AgentError, AgentSession, SessionStatus, TranscriptMessage};
use crate::security::resolve_safe_workspace;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TranscriptPage {
    pub messages: Vec<TranscriptMessage>,
    pub total_count: usize,
    pub has_more: bool,
    pub is_running: bool,
    pub current_action: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArtifactSummary {
    pub name: String,
    pub title: String,
    pub size_bytes: u64,
    pub modified_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArtifactDetail {
    pub name: String,
    pub title: String,
    pub content: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedAttachment {
    pub filename: String,
    pub path: String,
    pub url: String,
    pub size_bytes: u64,
    pub kind: String,
}

#[must_use]
pub fn home_dir() -> PathBuf {
    env::var_os("HOME")
        .or_else(|| env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

#[must_use]
pub fn default_antigravity_brain_dir() -> PathBuf {
    home_dir().join(".gemini").join("antigravity").join("brain")
}

#[must_use]
pub fn default_antigravity_db_path() -> PathBuf {
    home_dir()
        .join(".gemini")
        .join("antigravity")
        .join("conversation_summaries.db")
}

#[must_use]
pub fn default_models_file_path() -> PathBuf {
    home_dir().join(".aipa").join("conversation_models.json")
}

#[must_use]
pub fn default_annotations_file_path() -> PathBuf {
    home_dir().join(".aipa").join("session_annotations.json")
}

#[must_use]
pub fn default_attachments_dir() -> PathBuf {
    home_dir().join(".aipa").join("attachments")
}

pub fn validate_single_segment_id<'a>(raw: &'a str, label: &str) -> Result<&'a str, AgentError> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.contains("..")
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains('\0')
    {
        return Err(AgentError::BadRequest(format!("invalid {label}")));
    }
    let path = Path::new(trimmed);
    let mut comps = path.components();
    match (comps.next(), comps.next()) {
        (Some(Component::Normal(_)), None) => Ok(trimmed),
        _ => Err(AgentError::BadRequest(format!("invalid {label}"))),
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SessionAnnotation {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub pinned: Option<bool>,
    #[serde(default)]
    pub archived: Option<bool>,
}

fn write_private_json_file(path: &Path, body: &str) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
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

pub fn load_conversation_models(path: &Path) -> HashMap<String, String> {
    let Ok(raw) = fs::read_to_string(path) else {
        return HashMap::new();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

pub fn save_conversation_model(path: &Path, session_id: &str, model: &str) -> std::io::Result<()> {
    let mut map = load_conversation_models(path);
    map.insert(session_id.to_string(), model.trim().to_ascii_lowercase());
    let body = serde_json::to_string_pretty(&map).unwrap_or_else(|_| "{}".to_string());
    write_private_json_file(path, &body)
}

pub fn load_session_annotations(path: &Path) -> HashMap<String, SessionAnnotation> {
    let Ok(raw) = fs::read_to_string(path) else {
        return HashMap::new();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

pub fn save_session_annotation(
    path: &Path,
    session_id: &str,
    title: Option<&str>,
    pinned: Option<bool>,
    archived: Option<bool>,
) -> std::io::Result<SessionAnnotation> {
    let mut map = load_session_annotations(path);
    let entry = map.entry(session_id.to_string()).or_default();
    if let Some(t) = title {
        let trimmed = t.trim();
        if !trimmed.is_empty() {
            entry.title = Some(trimmed.chars().take(120).collect());
        }
    }
    if let Some(p) = pinned {
        entry.pinned = Some(p);
    }
    if let Some(a) = archived {
        entry.archived = Some(a);
    }
    let updated = entry.clone();
    let body = serde_json::to_string_pretty(&map).unwrap_or_else(|_| "{}".to_string());
    write_private_json_file(path, &body)?;
    Ok(updated)
}

#[derive(Debug, Deserialize)]
struct DbSummaryRow {
    conversation_id: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    preview: String,
    #[serde(default)]
    step_count: u64,
    #[serde(default)]
    last_modified_time: String,
    #[serde(default)]
    workspace_uris: String,
    #[serde(default)]
    status: String,
    #[serde(default)]
    parent_conversation_id: String,
    #[serde(default)]
    nesting_depth: u64,
}

pub fn read_antigravity_db_sessions(
    db_path: &Path,
    brain_dir: &Path,
    allowed_workspaces: &[PathBuf],
    models: &HashMap<String, String>,
) -> Vec<AgentSession> {
    if !db_path.is_file() {
        return Vec::new();
    }

    let sql = "SELECT conversation_id, title, preview, step_count, last_modified_time, workspace_uris, status, parent_conversation_id, nesting_depth FROM conversation_summaries ORDER BY last_modified_time DESC LIMIT 120;";
    let Ok(output) = Command::new("/usr/bin/sqlite3")
        .arg("-cmd")
        .arg(".timeout 1500")
        .arg("-json")
        .arg(db_path)
        .arg(sql)
        .output()
    else {
        return Vec::new();
    };

    if !output.status.success() {
        return Vec::new();
    }

    let Ok(rows) = serde_json::from_slice::<Vec<DbSummaryRow>>(&output.stdout) else {
        return Vec::new();
    };

    let mut sessions = Vec::with_capacity(rows.len());
    for row in rows {
        let raw_workspace = parse_first_workspace_uri(&row.workspace_uris);
        let workspace = if !allowed_workspaces.is_empty() {
            match resolve_safe_workspace(allowed_workspaces, &raw_workspace) {
                Ok(safe_ws) => safe_ws,
                Err(_) => continue,
            }
        } else {
            raw_workspace
        };

        let is_subagent = !row.parent_conversation_id.trim().is_empty()
            || row.nesting_depth > 0
            || row.workspace_uris.contains("worktrees")
            || row.workspace_uris.contains("/branches/")
            || row.workspace_uris.contains("/step-")
            || row.preview.trim_start().starts_with("<UPSTREAM_ARTIFACT")
            || row.preview.trim_start().starts_with("<SYSTEM_MESSAGE>");

        let mut title = strip_xml_tags(row.title.trim());
        if title.is_empty() {
            title = first_non_empty_line(&strip_xml_tags(row.preview.trim()), 70);
        }
        if title.is_empty() {
            title = extract_first_user_title_from_log(brain_dir, &row.conversation_id)
                .unwrap_or_else(|| {
                    if is_subagent {
                        "Subagente".to_string()
                    } else {
                        "Conversacion".to_string()
                    }
                });
        }

        let upper_status = row.status.to_ascii_uppercase();
        let status = if upper_status.contains("ERROR") || upper_status.contains("FAIL") {
            SessionStatus::Error
        } else {
            SessionStatus::Idle
        };

        let preview = clean_concise_preview(&row.preview, &title, 180)
            .or_else(|| extract_latest_preview_from_log(brain_dir, &row.conversation_id, &title));

        sessions.push(AgentSession {
            id: row.conversation_id.clone(),
            title,
            workspace,
            status,
            provider: "antigravity".to_string(),
            pending_interactions: Vec::new(),
            updated_at: normalize_db_timestamp(&row.last_modified_time),
            is_subagent,
            parent_session_id: (!row.parent_conversation_id.trim().is_empty())
                .then(|| row.parent_conversation_id.trim().to_string()),
            step_count: row.step_count,
            model: models.get(&row.conversation_id).cloned(),
            preview,
            pinned: false,
            archived: false,
            read_only: false,
            automation_name: None,
        });
    }

    sessions
}

fn strip_markdown_links(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '['
            && let Some(close_bracket_rel) = chars[i + 1..].iter().position(|&c| c == ']')
        {
            let close_bracket = i + 1 + close_bracket_rel;
            if close_bracket + 1 < chars.len()
                && chars[close_bracket + 1] == '('
                && let Some(close_paren_rel) =
                    chars[close_bracket + 2..].iter().position(|&c| c == ')')
            {
                let close_paren = close_bracket + 2 + close_paren_rel;
                let label: String = chars[i + 1..close_bracket].iter().collect();
                let url: String = chars[close_bracket + 2..close_paren].iter().collect();
                let is_file_link = url.starts_with("file://")
                    || label.ends_with(".rs")
                    || label.ends_with(".ts")
                    || label.ends_with(".tsx")
                    || label.ends_with(".py");
                if !is_file_link {
                    out.push_str(&label);
                }
                i = close_paren + 1;
                continue;
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

fn strip_technical_parens_and_urls(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut depth = 0usize;
    let mut buf = String::new();
    for ch in input.chars() {
        if ch == '(' {
            if depth == 0 {
                buf.clear();
            } else {
                buf.push(ch);
            }
            depth += 1;
        } else if ch == ')' && depth > 0 {
            depth -= 1;
            if depth == 0 {
                let inner = buf.trim();
                let is_noise = inner.contains('=')
                    || inner.contains("file://")
                    || inner.contains("http")
                    || inner.contains('/')
                    || inner.contains('_')
                    || inner.ends_with(".rs")
                    || inner.ends_with(".ts")
                    || inner.ends_with(".tsx")
                    || inner.ends_with(".py")
                    || is_camel_identifier(inner);
                if !is_noise && !inner.is_empty() {
                    out.push('(');
                    out.push_str(inner);
                    out.push(')');
                }
            } else {
                buf.push(ch);
            }
        } else if depth > 0 {
            buf.push(ch);
        } else {
            out.push(ch);
        }
    }
    let spaced = out
        .split_whitespace()
        .filter(|tok| {
            !tok.starts_with("http://")
                && !tok.starts_with("https://")
                && !tok.starts_with("file://")
        })
        .collect::<Vec<_>>()
        .join(" ");
    spaced
        .replace(" .", ".")
        .replace(" ,", ",")
        .replace(" ;", ";")
        .replace(" :", ":")
}

fn is_camel_identifier(s: &str) -> bool {
    !s.is_empty()
        && !s.contains(' ')
        && s.chars().any(|c| c.is_ascii_lowercase())
        && s.chars().any(|c| c.is_ascii_uppercase())
}

fn is_boilerplate_or_emoji(ch: char) -> bool {
    let code = ch as u32;
    matches!(code, 0x1F300..=0x1FAFF | 0x2600..=0x27BF | 0xFE00..=0xFE0F)
}

fn is_technical_chatter_line(low: &str) -> bool {
    low.contains("file://")
        || low.contains("cargo ")
        || low.contains("npx ")
        || low.contains("vitest")
        || low.contains("launchctl")
        || low.contains("apps/")
        || low.contains("src/")
        || low.contains("node_modules")
        || low.contains("passed,")
        || low.starts_with('|')
}

pub fn clean_concise_preview(raw_preview: &str, title: &str, max_chars: usize) -> Option<String> {
    let body = extract_user_request_body(raw_preview);
    let stripped = strip_xml_tags(body);
    let mut lines = Vec::new();
    let mut fallback_lines = Vec::new();
    for raw_line in stripped.lines() {
        let mut line = raw_line.trim();
        let was_heading = line.starts_with('#');
        while line.starts_with('#') || line.starts_with('>') {
            line = line[1..].trim_start();
        }
        line = line
            .strip_prefix("- ")
            .or_else(|| line.strip_prefix("* "))
            .unwrap_or(line)
            .trim();
        if line.is_empty()
            || line.starts_with("---")
            || line.starts_with("```")
            || line.starts_with("Created At:")
            || line.starts_with("The following is a summary")
        {
            continue;
        }
        let no_links = strip_markdown_links(line);
        let no_emoji: String = no_links
            .chars()
            .filter(|&c| !is_boilerplate_or_emoji(c))
            .collect();
        let no_md = no_emoji.replace('`', "").replace("**", "");
        let sanitized = strip_technical_parens_and_urls(&no_md);
        let cleaned = sanitized.trim_end_matches(':').trim().to_string();
        let low = cleaned.to_ascii_lowercase();
        let skip_heading = was_heading
            && matches!(
                low.as_str(),
                "resumen"
                    | "summary"
                    | "verificacion"
                    | "verificacion ejecutada"
                    | "archivos"
                    | "pruebas"
            );
        if skip_heading || cleaned.len() < 8 {
            continue;
        }
        if fallback_lines.len() < 2 {
            fallback_lines.push(cleaned.clone());
        }
        if !is_technical_chatter_line(&low) {
            lines.push(cleaned);
            if lines.len() >= 2 {
                break;
            }
        }
    }
    let chosen = if !lines.is_empty() {
        lines
    } else {
        fallback_lines
    };
    let joined = chosen.join(" ");
    let trimmed = joined.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case(title.trim()) {
        return None;
    }
    if trimmed.chars().count() <= max_chars {
        Some(trimmed.to_string())
    } else {
        let cut: String = trimmed.chars().take(max_chars.saturating_sub(3)).collect();
        Some(format!("{}...", cut.trim_end()))
    }
}

fn read_db_preview_map(db_path: &Path) -> HashMap<String, String> {
    let mut out = HashMap::new();
    if !db_path.is_file() {
        return out;
    }
    let Ok(output) = Command::new("/usr/bin/sqlite3")
        .arg("-cmd")
        .arg(".timeout 1000")
        .arg("-json")
        .arg(db_path)
        .arg("SELECT conversation_id, preview FROM conversation_summaries ORDER BY last_modified_time DESC LIMIT 120;")
        .output()
    else {
        return out;
    };
    if !output.status.success() {
        return out;
    }
    #[derive(Deserialize)]
    struct Row {
        conversation_id: String,
        #[serde(default)]
        preview: String,
    }
    if let Ok(rows) = serde_json::from_slice::<Vec<Row>>(&output.stdout) {
        for r in rows {
            if !r.preview.trim().is_empty() {
                out.insert(r.conversation_id, r.preview);
            }
        }
    }
    out
}

fn extract_latest_preview_from_log(
    brain_dir: &Path,
    session_id: &str,
    title: &str,
) -> Option<String> {
    let Ok(safe_id) = validate_single_segment_id(session_id, "session_id") else {
        return None;
    };
    let logs_dir = brain_dir
        .join(safe_id)
        .join(".system_generated")
        .join("logs");
    let full_log_path = logs_dir.join("transcript_full.jsonl");
    let compact_log_path = logs_dir.join("transcript.jsonl");
    let log_path = if full_log_path.is_file() {
        full_log_path
    } else {
        compact_log_path
    };
    let mut file = File::open(log_path).ok()?;
    let len = file.metadata().ok()?.len();
    const TAIL_BYTES: u64 = 64 * 1024;
    if len > TAIL_BYTES {
        file.seek(SeekFrom::End(-(TAIL_BYTES as i64))).ok()?;
    }
    let mut buf = Vec::with_capacity(len.min(TAIL_BYTES) as usize);
    file.read_to_end(&mut buf).ok()?;
    let raw = String::from_utf8_lossy(&buf);
    let mut user_fallback: Option<String> = None;
    for line in raw.lines().rev().take(180) {
        let Ok(entry) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        let step_type = entry.get("type").and_then(Value::as_str).unwrap_or("");
        let src = entry.get("source").and_then(Value::as_str).unwrap_or("");
        let content = entry.get("content").and_then(Value::as_str).unwrap_or("");
        if content.trim().is_empty() || content.starts_with("Created At:") {
            continue;
        }
        if (src == "MODEL" || step_type == "PLANNER_RESPONSE")
            && let Some(preview) = clean_concise_preview(content, title, 180)
        {
            return Some(preview);
        }
        if (step_type == "USER_INPUT" || src == "USER_EXPLICIT") && user_fallback.is_none() {
            user_fallback = clean_concise_preview(content, title, 180);
        }
    }
    user_fallback
}

fn load_antigravity_automation_map(sidecar_dir: &Path) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let Ok(entries) = fs::read_dir(sidecar_dir) else {
        return map;
    };
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let Some(name) = dir.file_name().and_then(|s| s.to_str()).map(str::trim) else {
            continue;
        };
        if name.is_empty() {
            continue;
        }
        let events_dir = dir.join("events");
        let Ok(event_files) = fs::read_dir(&events_dir) else {
            continue;
        };
        for ev in event_files.flatten() {
            let ev_path = ev.path();
            if ev_path.extension().and_then(|s| s.to_str()) != Some("json") {
                continue;
            }
            let Ok(raw) = fs::read_to_string(&ev_path) else {
                continue;
            };
            let Ok(val) = serde_json::from_str::<Value>(&raw) else {
                continue;
            };
            if let Some(conv_id) = val
                .get("payload")
                .and_then(|p| p.get("newConversation"))
                .and_then(|nc| nc.get("conversationId"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                map.insert(conv_id.to_string(), name.to_string());
            }
        }
    }
    map
}

pub fn enrich_sessions_metadata(
    sessions: &mut [AgentSession],
    db_path: &Path,
    brain_dir: &Path,
    annotations_path: &Path,
    antigravity_enabled: bool,
) {
    let annotations = load_session_annotations(annotations_path);
    let automation_map = if antigravity_enabled {
        brain_dir
            .parent()
            .map(|p| load_antigravity_automation_map(&p.join("sidecar_data")))
            .unwrap_or_default()
    } else {
        HashMap::new()
    };
    let needs_db_preview = antigravity_enabled
        && sessions.iter().any(|s| {
            s.preview.is_none()
                && crate::config::normalize_agent_id(&s.provider) == Some("antigravity")
        });
    let db_previews = if needs_db_preview {
        read_db_preview_map(db_path)
    } else {
        HashMap::new()
    };

    let mut log_peeks = 0usize;
    for session in sessions.iter_mut() {
        if let Some(ann) = annotations.get(&session.id) {
            if let Some(t) = ann
                .title
                .as_deref()
                .map(str::trim)
                .filter(|v| !v.is_empty())
            {
                session.title = t.to_string();
            }
            if let Some(p) = ann.pinned {
                session.pinned = p;
            }
            if let Some(a) = ann.archived {
                session.archived = a;
            }
        }
        let is_antigravity = antigravity_enabled
            && crate::config::normalize_agent_id(&session.provider) == Some("antigravity");
        if is_antigravity
            && session.automation_name.is_none()
            && let Some(auto_name) = automation_map.get(&session.id)
        {
            session.automation_name = Some(auto_name.clone());
        }
        if is_antigravity
            && session.preview.is_none()
            && let Some(raw_db_prev) = db_previews.get(&session.id)
        {
            session.preview = clean_concise_preview(raw_db_prev, &session.title, 180);
        }
        if is_antigravity && session.preview.is_none() && !session.is_subagent && log_peeks < 12 {
            log_peeks += 1;
            session.preview =
                extract_latest_preview_from_log(brain_dir, &session.id, &session.title);
        }
    }
}

fn parse_first_workspace_uri(raw: &str) -> PathBuf {
    if let Ok(arr) = serde_json::from_str::<Vec<String>>(raw)
        && let Some(first) = arr.first()
    {
        let stripped = first.trim().strip_prefix("file://").unwrap_or(first.trim());
        return PathBuf::from(stripped);
    }
    PathBuf::new()
}

fn normalize_db_timestamp(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Utc::now().to_rfc3339();
    }
    trimmed.replacen(' ', "T", 1)
}

fn strip_xml_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut inside = false;
    for ch in input.chars() {
        match ch {
            '<' => inside = true,
            '>' => inside = false,
            _ if !inside => out.push(ch),
            _ => {}
        }
    }
    out.trim().to_string()
}

fn first_non_empty_line(text: &str, max_chars: usize) -> String {
    for line in text.lines() {
        let cleaned = line.trim();
        if !cleaned.is_empty() {
            return cleaned.chars().take(max_chars).collect();
        }
    }
    String::new()
}

fn extract_first_user_title_from_log(brain_dir: &Path, session_id: &str) -> Option<String> {
    let Ok(safe_id) = validate_single_segment_id(session_id, "session_id") else {
        return None;
    };
    let logs_dir = brain_dir
        .join(safe_id)
        .join(".system_generated")
        .join("logs");
    let full_log_path = logs_dir.join("transcript_full.jsonl");
    let compact_log_path = logs_dir.join("transcript.jsonl");
    let log_path = if full_log_path.is_file() {
        full_log_path
    } else {
        compact_log_path
    };
    let raw = fs::read_to_string(log_path).ok()?;
    for line in raw.lines().take(12) {
        let Ok(entry) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        let step_type = entry.get("type").and_then(Value::as_str).unwrap_or("");
        let src = entry.get("source").and_then(Value::as_str).unwrap_or("");
        if step_type == "USER_INPUT" || src == "USER_EXPLICIT" {
            let content = entry.get("content").and_then(Value::as_str).unwrap_or("");
            let cleaned = strip_xml_tags(extract_user_request_body(content));
            let title = first_non_empty_line(&cleaned, 65);
            if !title.is_empty() {
                return Some(title);
            }
        }
    }
    None
}

fn extract_user_request_body(raw: &str) -> &str {
    if let Some(start) = raw.find("<USER_REQUEST>") {
        let rest = &raw[start + "<USER_REQUEST>".len()..];
        if let Some(end) = rest.find("</USER_REQUEST>") {
            return rest[..end].trim();
        }
    }
    raw.trim()
}

pub fn read_local_transcript_page(
    brain_dir: &Path,
    session_id: &str,
    limit: usize,
    offset: usize,
) -> Result<Option<TranscriptPage>, AgentError> {
    let safe_id = validate_single_segment_id(session_id, "session_id")?;
    let logs_dir = brain_dir
        .join(safe_id)
        .join(".system_generated")
        .join("logs");
    let full_log_path = logs_dir.join("transcript_full.jsonl");
    let compact_log_path = logs_dir.join("transcript.jsonl");
    let log_path = if full_log_path.is_file() {
        full_log_path
    } else {
        compact_log_path
    };

    if !log_path.is_file() {
        return Ok(None);
    }

    let raw = fs::read_to_string(&log_path).map_err(|err| {
        AgentError::ProviderFailure(format!("failed to read transcript log: {err}"))
    })?;

    let mut messages: Vec<TranscriptMessage> = Vec::new();
    let mut last_entry: Option<Value> = None;

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(entry) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        last_entry = Some(entry.clone());

        let step_type = entry.get("type").and_then(Value::as_str).unwrap_or("");
        let source = entry.get("source").and_then(Value::as_str).unwrap_or("");
        let step_idx = entry
            .get("step_index")
            .and_then(Value::as_u64)
            .unwrap_or(messages.len() as u64);
        let timestamp = entry
            .get("created_at")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let raw_content = entry.get("content").and_then(Value::as_str).unwrap_or("");

        if step_type == "USER_INPUT" || source == "USER_EXPLICIT" {
            let body = extract_user_request_body(raw_content);
            if body.is_empty() {
                continue;
            }
            messages.push(TranscriptMessage {
                id: format!("{safe_id}:step-{step_idx}"),
                role: "user".to_string(),
                content: body.to_string(),
                timestamp,
                step_type: Some("USER_INPUT".to_string()),
                question_data: None,
                image_url: None,
            });
        } else if step_type == "SYSTEM_MESSAGE" && raw_content.contains("content=") {
            if raw_content.contains("/task-")
                || raw_content.contains("Task id \"")
                || raw_content.contains("finished with result:")
            {
                continue;
            }
            if let Some(idx) = raw_content.find("content=") {
                let rest = &raw_content[idx + "content=".len()..];
                let cleaned = rest.split("</SYSTEM_MESSAGE>").next().unwrap_or("").trim();
                if cleaned.is_empty()
                    || cleaned.starts_with("[Notice]")
                    || cleaned.contains("Tool execution was canceled")
                {
                    continue;
                }
                messages.push(TranscriptMessage {
                    id: format!("{safe_id}:step-{step_idx}"),
                    role: "user".to_string(),
                    content: cleaned.to_string(),
                    timestamp,
                    step_type: Some("USER_INPUT".to_string()),
                    question_data: None,
                    image_url: None,
                });
            }
        } else if step_type == "PLANNER_RESPONSE" {
            let questions = parse_question_calls(&entry);
            if !questions.is_empty() {
                for (q_idx, q) in questions.into_iter().enumerate() {
                    let q_text = q
                        .get("question")
                        .and_then(Value::as_str)
                        .unwrap_or("Pregunta")
                        .to_string();
                    messages.push(TranscriptMessage {
                        id: format!("{safe_id}:step-{step_idx}:q-{q_idx}"),
                        role: "assistant".to_string(),
                        content: if raw_content.trim().is_empty() {
                            q_text
                        } else {
                            raw_content.trim().to_string()
                        },
                        timestamp: timestamp.clone(),
                        step_type: Some("QUESTION".to_string()),
                        question_data: Some(q),
                        image_url: None,
                    });
                }
            } else if !raw_content.trim().is_empty() {
                messages.push(TranscriptMessage {
                    id: format!("{safe_id}:step-{step_idx}"),
                    role: "assistant".to_string(),
                    content: raw_content.trim().to_string(),
                    timestamp,
                    step_type: Some("PLANNER_RESPONSE".to_string()),
                    question_data: None,
                    image_url: None,
                });
            }
        }
    }

    let (is_running, current_action) = detect_live_action(last_entry.as_ref());
    let total_count = messages.len();
    let end = total_count.saturating_sub(offset);
    let start = end.saturating_sub(limit);
    let page = messages[start..end].to_vec();

    Ok(Some(TranscriptPage {
        messages: page,
        total_count,
        has_more: start > 0,
        is_running,
        current_action,
    }))
}

fn parse_question_calls(entry: &Value) -> Vec<Value> {
    let mut out = Vec::new();
    let Some(calls) = entry.get("tool_calls").and_then(Value::as_array) else {
        return out;
    };
    for tc in calls {
        if tc.get("name").and_then(Value::as_str) != Some("ask_question") {
            continue;
        }
        let raw_qs = tc.get("args").and_then(|a| a.get("questions"));
        let parsed: Vec<Value> = match raw_qs {
            Some(Value::Array(arr)) => arr.clone(),
            Some(Value::Object(_)) => vec![raw_qs.cloned().unwrap_or(Value::Null)],
            Some(Value::String(s)) => serde_json::from_str(s).unwrap_or_default(),
            _ => Vec::new(),
        };
        for q in parsed {
            if q.is_object() {
                out.push(json!({
                    "question": q.get("question").and_then(Value::as_str).unwrap_or(""),
                    "options": q.get("options").cloned().unwrap_or_else(|| json!([])),
                    "is_multi_select": q.get("is_multi_select").and_then(Value::as_bool).unwrap_or(false),
                    "answered": false,
                }));
            }
        }
    }
    out
}

fn detect_live_action(last_entry: Option<&Value>) -> (bool, Option<String>) {
    let Some(entry) = last_entry else {
        return (false, None);
    };
    let step_type = entry.get("type").and_then(Value::as_str).unwrap_or("");
    let source = entry.get("source").and_then(Value::as_str).unwrap_or("");
    let content = entry.get("content").and_then(Value::as_str).unwrap_or("");

    if matches!(source, "USER" | "USER_EXPLICIT")
        || (step_type == "SYSTEM_MESSAGE"
            && !content.contains("/task-")
            && !content.contains("Task id "))
    {
        return (true, Some("Pensando y analizando...".to_string()));
    }
    if step_type == "PLANNER_RESPONSE" {
        if let Some(calls) = entry.get("tool_calls").and_then(Value::as_array)
            && let Some(first) = calls.first()
        {
            let summary = first
                .get("args")
                .and_then(|a| a.get("toolSummary"))
                .and_then(Value::as_str)
                .map(|s| {
                    s.trim_matches(|c| matches!(c, '"' | '\'' | ','))
                        .to_string()
                });
            let name = first
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("herramienta");
            return (
                true,
                Some(summary.unwrap_or_else(|| format!("Ejecutando {name}"))),
            );
        }
        if !content.trim().is_empty() {
            return (false, None);
        }
    }
    if matches!(step_type, "GENERIC" | "TOOL_OUTPUT") {
        return (true, Some("Procesando resultado...".to_string()));
    }
    (false, None)
}

pub fn list_session_artifacts(
    brain_dir: &Path,
    session_id: &str,
) -> Result<Vec<ArtifactSummary>, AgentError> {
    let safe_id = validate_single_segment_id(session_id, "session_id")?;
    let session_dir = brain_dir.join(safe_id);
    if !session_dir.is_dir() {
        return Ok(Vec::new());
    }

    let entries = fs::read_dir(&session_dir)
        .map_err(|err| AgentError::ProviderFailure(format!("failed to list artifacts: {err}")))?;

    let mut items = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() || path.extension().and_then(|e| e.to_str()) != Some("md") {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let title = fs::read_to_string(&path)
            .ok()
            .and_then(|raw| {
                raw.lines()
                    .find(|l| !l.trim().is_empty())
                    .map(|l| l.trim().trim_start_matches('#').trim().to_string())
            })
            .filter(|t| !t.is_empty())
            .unwrap_or_else(|| name.clone());

        let modified_at = meta
            .modified()
            .ok()
            .map(|m| chrono::DateTime::<Utc>::from(m).to_rfc3339())
            .unwrap_or_default();

        items.push(ArtifactSummary {
            name,
            title,
            size_bytes: meta.len(),
            modified_at,
        });
    }

    items.sort_by(|a, b| b.modified_at.cmp(&a.modified_at));
    Ok(items)
}

pub fn read_session_artifact(
    brain_dir: &Path,
    session_id: &str,
    filename: &str,
) -> Result<ArtifactDetail, AgentError> {
    let safe_id = validate_single_segment_id(session_id, "session_id")?;
    let safe_name = validate_single_segment_id(filename, "filename")?;
    if !safe_name.ends_with(".md") {
        return Err(AgentError::BadRequest(
            "only markdown artifacts can be read".to_string(),
        ));
    }

    let session_dir = brain_dir.join(safe_id);
    let canonical_base = fs::canonicalize(&session_dir)
        .map_err(|_| AgentError::SessionNotFound(session_id.to_string()))?;
    let target = fs::canonicalize(session_dir.join(safe_name))
        .map_err(|_| AgentError::InteractionNotFound(safe_name.to_string()))?;

    if !target.starts_with(&canonical_base) || !target.is_file() {
        return Err(AgentError::BadRequest("invalid artifact path".to_string()));
    }

    let content = fs::read_to_string(&target)
        .map_err(|err| AgentError::ProviderFailure(format!("failed to read artifact: {err}")))?;
    let size_bytes = content.len() as u64;
    let title = content
        .lines()
        .find(|l| !l.trim().is_empty())
        .map(|l| l.trim().trim_start_matches('#').trim().to_string())
        .filter(|t| !t.is_empty())
        .unwrap_or_else(|| safe_name.to_string());

    Ok(ArtifactDetail {
        name: safe_name.to_string(),
        title,
        content,
        size_bytes,
    })
}

pub fn read_session_artifact_image(
    brain_dir: &Path,
    session_id: &str,
    filename: &str,
) -> Result<PathBuf, AgentError> {
    let safe_id = validate_single_segment_id(session_id, "session_id")?;
    let safe_name = validate_single_segment_id(filename, "filename")?;
    let ext = Path::new(safe_name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.trim().to_ascii_lowercase())
        .unwrap_or_default();
    if !matches!(
        ext.as_str(),
        "png" | "jpg" | "jpeg" | "webp" | "heic" | "heif" | "gif"
    ) {
        return Err(AgentError::BadRequest(
            "only image artifacts can be served".to_string(),
        ));
    }

    let session_dir = brain_dir.join(safe_id);
    let canonical_base = fs::canonicalize(&session_dir)
        .map_err(|_| AgentError::SessionNotFound(session_id.to_string()))?;
    let target = fs::canonicalize(session_dir.join(safe_name))
        .map_err(|_| AgentError::InteractionNotFound(safe_name.to_string()))?;

    if !target.starts_with(&canonical_base) || !target.is_file() {
        return Err(AgentError::BadRequest("invalid image path".to_string()));
    }
    Ok(target)
}

pub fn save_session_attachment(
    attachments_root: &Path,
    session_id: &str,
    original_filename: &str,
    bytes: &[u8],
) -> Result<SavedAttachment, AgentError> {
    const MAX_BYTES: usize = 50 * 1024 * 1024;
    if bytes.is_empty() {
        return Err(AgentError::BadRequest("attachment is empty".to_string()));
    }
    if bytes.len() > MAX_BYTES {
        return Err(AgentError::BadRequest(
            "attachment exceeds 20 MB limit".to_string(),
        ));
    }

    let safe_id = validate_single_segment_id(session_id, "session_id")?;
    let ext = Path::new(original_filename)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.trim().to_ascii_lowercase())
        .filter(|e| {
            matches!(
                e.as_str(),
                "png"
                    | "jpg"
                    | "jpeg"
                    | "webp"
                    | "heic"
                    | "heif"
                    | "mp4"
                    | "mov"
                    | "m4v"
                    | "webm"
                    | "pdf"
                    | "txt"
                    | "log"
                    | "md"
                    | "json"
                    | "csv"
            )
        })
        .ok_or_else(|| AgentError::BadRequest("unsupported attachment extension".to_string()))?;

    let kind = if matches!(
        ext.as_str(),
        "png" | "jpg" | "jpeg" | "webp" | "heic" | "heif"
    ) {
        "image"
    } else if matches!(ext.as_str(), "mp4" | "mov" | "m4v" | "webm") {
        "video"
    } else {
        "document"
    }
    .to_string();

    let session_dir = attachments_root.join(safe_id);
    fs::create_dir_all(&session_dir).map_err(|err| {
        AgentError::ProviderFailure(format!("failed to create attachment dir: {err}"))
    })?;
    #[cfg(unix)]
    {
        let _ = fs::set_permissions(attachments_root, fs::Permissions::from_mode(0o700));
        let _ = fs::set_permissions(&session_dir, fs::Permissions::from_mode(0o700));
    }

    let canonical_root = fs::canonicalize(attachments_root).map_err(|err| {
        AgentError::ProviderFailure(format!("failed to resolve attachment root: {err}"))
    })?;
    let canonical_session_dir = fs::canonicalize(&session_dir).map_err(|err| {
        AgentError::ProviderFailure(format!("failed to resolve session attachment dir: {err}"))
    })?;
    if !canonical_session_dir.starts_with(&canonical_root) {
        return Err(AgentError::BadRequest(
            "invalid session attachment directory".to_string(),
        ));
    }

    let stored_name = format!("{}.{}", Uuid::new_v4(), ext);
    let target = canonical_session_dir.join(&stored_name);
    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&target)
        .map_err(|err| AgentError::ProviderFailure(format!("failed to store attachment: {err}")))?;
    file.write_all(bytes)
        .map_err(|err| AgentError::ProviderFailure(format!("failed to write attachment: {err}")))?;
    #[cfg(unix)]
    let _ = fs::set_permissions(&target, fs::Permissions::from_mode(0o600));

    Ok(SavedAttachment {
        filename: stored_name.clone(),
        path: target.display().to_string(),
        url: format!("/v1/agents/sessions/{safe_id}/attachments/{stored_name}"),
        size_bytes: bytes.len() as u64,
        kind,
    })
}

pub fn read_session_attachment(
    attachments_root: &Path,
    session_id: &str,
    filename: &str,
) -> Result<PathBuf, AgentError> {
    let safe_id = validate_single_segment_id(session_id, "session_id")?;
    let safe_name = validate_single_segment_id(filename, "filename")?;
    let session_dir = attachments_root.join(safe_id);
    let canonical_base = fs::canonicalize(&session_dir)
        .map_err(|_| AgentError::InteractionNotFound(safe_name.to_string()))?;
    let target = fs::canonicalize(session_dir.join(safe_name))
        .map_err(|_| AgentError::InteractionNotFound(safe_name.to_string()))?;
    if !target.starts_with(&canonical_base) || !target.is_file() {
        return Err(AgentError::BadRequest(
            "invalid attachment path".to_string(),
        ));
    }
    Ok(target)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn antigravity_previews_never_enrich_other_providers() {
        let dir = tempfile::tempdir().unwrap();
        let log_dir = dir.path().join("same/.system_generated/logs");
        fs::create_dir_all(&log_dir).unwrap();
        fs::write(
            log_dir.join("transcript.jsonl"),
            r#"{"source":"MODEL","content":"Private Antigravity content"}"#,
        )
        .unwrap();
        let session = |provider: &str| -> AgentSession {
            serde_json::from_value(serde_json::json!({
                "id": "same",
                "title": "Session",
                "workspace": "/tmp",
                "status": "idle",
                "provider": provider,
            }))
            .unwrap()
        };
        let mut sessions = vec![session("copilot"), session("antigravity")];
        enrich_sessions_metadata(
            &mut sessions,
            &dir.path().join("missing.db"),
            dir.path(),
            &dir.path().join("annotations.json"),
            true,
        );
        assert_eq!(sessions[0].preview, None);
        assert_eq!(
            sessions[1].preview.as_deref(),
            Some("Private Antigravity content")
        );
        let mut disabled = vec![session("antigravity")];
        enrich_sessions_metadata(
            &mut disabled,
            &dir.path().join("missing.db"),
            dir.path(),
            &dir.path().join("annotations.json"),
            false,
        );
        assert_eq!(disabled[0].preview, None);
    }

    #[test]
    fn maps_antigravity_sidecar_events_to_automation_name() {
        let root = tempfile::tempdir().unwrap();
        let brain = root.path().join("brain");
        let events = root
            .path()
            .join("sidecar_data")
            .join("nightly-health-check")
            .join("events");
        fs::create_dir_all(&brain).unwrap();
        fs::create_dir_all(&events).unwrap();
        fs::write(
            events.join("ev1.json"),
            r#"{"payload":{"newConversation":{"conversationId":"auto-1","prompt":"check"}}}"#,
        )
        .unwrap();

        let mut sessions: Vec<AgentSession> = vec![
            serde_json::from_value(serde_json::json!({
                "id": "auto-1",
                "title": "Auto Run",
                "workspace": "/tmp",
                "status": "idle",
                "provider": "antigravity"
            }))
            .unwrap(),
            serde_json::from_value(serde_json::json!({
                "id": "normal-1",
                "title": "Normal Chat",
                "workspace": "/tmp",
                "status": "idle",
                "provider": "antigravity"
            }))
            .unwrap(),
        ];
        enrich_sessions_metadata(
            &mut sessions,
            &root.path().join("missing.db"),
            &brain,
            &root.path().join("annotations.json"),
            true,
        );
        assert_eq!(
            sessions[0].automation_name.as_deref(),
            Some("nightly-health-check")
        );
        assert_eq!(sessions[1].automation_name, None);
    }

    #[test]
    fn clean_concise_preview_strips_markdown_and_avoids_duplicate_title() {
        assert_eq!(clean_concise_preview("Same Title", "Same Title", 120), None);
        let raw = "### Resumen\n- Se reparo la subida `FormData` en iOS **sin** errores (instalados=3, errores=0) en [aipaClient.ts](file:///tmp/aipaClient.ts).";
        assert_eq!(
            clean_concise_preview(raw, "Otro titulo", 120),
            Some("Se reparo la subida FormData en iOS sin errores en.".to_string())
        );
        let raw_camel = "Corregido el enrutamiento determinista (resolveConvId) en Proyectos.";
        assert_eq!(
            clean_concise_preview(raw_camel, "Otro", 120),
            Some("Corregido el enrutamiento determinista en Proyectos.".to_string())
        );
    }

    #[test]
    fn session_annotations_persist_and_merge_fields() {
        let dir = env::temp_dir().join(format!("aipa-ann-test-{}", Uuid::new_v4()));
        let path = dir.join("annotations.json");

        save_session_annotation(&path, "sess-1", Some("Mi Ancla"), Some(true), None)
            .expect("save initial annotation");
        let saved = save_session_annotation(&path, "sess-1", None, None, Some(true))
            .expect("merge archived");

        assert_eq!(saved.title.as_deref(), Some("Mi Ancla"));
        assert_eq!(saved.pinned, Some(true));
        assert_eq!(saved.archived, Some(true));

        let loaded = load_session_annotations(&path);
        assert_eq!(
            loaded.get("sess-1").and_then(|v| v.title.as_deref()),
            Some("Mi Ancla")
        );
        let _ = fs::remove_dir_all(&dir);
    }
}
