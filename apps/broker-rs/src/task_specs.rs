//! Sidecar rich-spec persistence for tracked tasks (`notes`, reference `links`, and image/file
//! `attachments`), keeping external tracker tables compact while giving agents direct access to
//! full prompts, URLs, and local file paths on disk.

use std::fs;
use std::path::{Path, PathBuf};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::providers::tracker::{TrackerError, validate_tracker_item_id};
use crate::session_extras::validate_single_segment_id;

fn sanitize_filename(raw: &str) -> String {
    let base = Path::new(raw.trim())
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("attachment.bin");
    let clean: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                c
            } else {
                '_'
            }
        })
        .take(100)
        .collect();
    let trimmed = clean.trim_matches('.');
    if trimmed.is_empty() {
        "attachment.bin".to_string()
    } else {
        trimmed.to_string()
    }
}

pub const MAX_TASK_ATTACHMENT_BYTES: usize = 20 * 1024 * 1024;
pub const MAX_TASK_NOTES_CHARS: usize = 24_000;
pub const MAX_TASK_LINKS: usize = 20;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TaskLink {
    pub id: String,
    pub url: String,
    #[serde(default)]
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TaskAttachment {
    pub id: String,
    pub filename: String,
    pub mime_type: String,
    pub size_bytes: u64,
    pub created_at: String,
    #[serde(default)]
    pub file_path: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct TaskSpec {
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub links: Vec<TaskLink>,
    #[serde(default)]
    pub attachments: Vec<TaskAttachment>,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct TaskSpecSummary {
    pub has_notes: bool,
    pub link_count: usize,
    pub attachment_count: usize,
}

fn spec_file_path(base_dir: &Path, item_id: &str) -> Result<PathBuf, TrackerError> {
    let valid = validate_tracker_item_id(item_id)?;
    Ok(base_dir.join(format!("{valid}.json")))
}

fn files_dir_path(base_dir: &Path, item_id: &str) -> Result<PathBuf, TrackerError> {
    let valid = validate_tracker_item_id(item_id)?;
    Ok(base_dir.join(valid).join("files"))
}

/// Validate a user-supplied reference link (only `http://` or `https://`).
pub fn validate_task_link_url(raw: &str) -> Result<String, TrackerError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2_048 {
        return Err(TrackerError::ProviderFailure(
            "link URL must be between 1 and 2048 characters".to_string(),
        ));
    }
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("http://") && !lower.starts_with("https://") {
        return Err(TrackerError::ProviderFailure(
            "only http:// and https:// reference links are allowed".to_string(),
        ));
    }
    if trimmed.chars().any(char::is_control) {
        return Err(TrackerError::ProviderFailure(
            "link URL contains invalid control characters".to_string(),
        ));
    }
    Ok(trimmed.to_string())
}

#[must_use]
pub fn load_task_spec(base_dir: &Path, item_id: &str) -> TaskSpec {
    let Ok(path) = spec_file_path(base_dir, item_id) else {
        return TaskSpec::default();
    };
    let Ok(raw) = fs::read_to_string(&path) else {
        return TaskSpec::default();
    };
    let mut spec: TaskSpec = serde_json::from_str(&raw).unwrap_or_default();
    if let Ok(dir) = files_dir_path(base_dir, item_id) {
        for att in &mut spec.attachments {
            att.file_path = dir.join(&att.filename).display().to_string();
        }
    }
    spec
}

#[must_use]
pub fn load_task_spec_summary(base_dir: &Path, item_id: &str) -> TaskSpecSummary {
    let spec = load_task_spec(base_dir, item_id);
    TaskSpecSummary {
        has_notes: !spec.notes.trim().is_empty(),
        link_count: spec.links.len(),
        attachment_count: spec.attachments.len(),
    }
}

pub fn save_task_spec_metadata(
    base_dir: &Path,
    item_id: &str,
    notes: String,
    links: Vec<TaskLink>,
) -> Result<TaskSpec, TrackerError> {
    let valid_id = validate_tracker_item_id(item_id)?;
    let mut current = load_task_spec(base_dir, valid_id);
    current.notes = notes.chars().take(MAX_TASK_NOTES_CHARS).collect();

    if links.len() > MAX_TASK_LINKS {
        return Err(TrackerError::ProviderFailure(format!(
            "a task may contain at most {MAX_TASK_LINKS} reference links"
        )));
    }
    let mut clean_links = Vec::with_capacity(links.len());
    for link in links {
        let url = validate_task_link_url(&link.url)?;
        let label: String = link.label.trim().chars().take(120).collect();
        let id = if link.id.trim().is_empty() {
            format!("lnk-{}", Uuid::new_v4())
        } else {
            link.id.trim().chars().take(64).collect()
        };
        clean_links.push(TaskLink { id, url, label });
    }
    current.links = clean_links;
    current.updated_at = Utc::now().to_rfc3339();
    persist_spec_atomic(base_dir, valid_id, &current)?;
    Ok(current)
}

pub fn save_task_attachment(
    base_dir: &Path,
    item_id: &str,
    raw_filename: &str,
    bytes: &[u8],
) -> Result<TaskAttachment, TrackerError> {
    let valid_id = validate_tracker_item_id(item_id)?;
    if bytes.is_empty() {
        return Err(TrackerError::ProviderFailure(
            "attachment file cannot be empty".to_string(),
        ));
    }
    if bytes.len() > MAX_TASK_ATTACHMENT_BYTES {
        return Err(TrackerError::ProviderFailure(
            "attachment exceeds the 20 MB limit".to_string(),
        ));
    }

    let safe_base = sanitize_filename(raw_filename);
    let unique_name = format!(
        "{}-{}",
        Utc::now().timestamp_millis(),
        safe_base
    );
    let dir = files_dir_path(base_dir, valid_id)?;
    fs::create_dir_all(&dir).map_err(|err| {
        TrackerError::ProviderFailure(format!("failed to create task files directory: {err}"))
    })?;
    let target = dir.join(&unique_name);
    fs::write(&target, bytes).map_err(|err| {
        TrackerError::ProviderFailure(format!("failed to write task attachment: {err}"))
    })?;

    let mime_type = guess_mime_type(&unique_name).to_string();
    let attachment = TaskAttachment {
        id: format!("att-{}", Uuid::new_v4()),
        filename: unique_name,
        mime_type,
        size_bytes: bytes.len() as u64,
        created_at: Utc::now().to_rfc3339(),
        file_path: target.display().to_string(),
    };

    let mut spec = load_task_spec(base_dir, valid_id);
    spec.attachments.push(attachment.clone());
    spec.updated_at = Utc::now().to_rfc3339();
    persist_spec_atomic(base_dir, valid_id, &spec)?;
    Ok(attachment)
}

pub fn read_task_attachment_path(
    base_dir: &Path,
    item_id: &str,
    filename: &str,
) -> Result<PathBuf, TrackerError> {
    let valid_id = validate_tracker_item_id(item_id)?;
    let safe_name = validate_single_segment_id(filename, "filename")
        .map_err(|err| TrackerError::ProviderFailure(err.to_string()))?;
    let dir = files_dir_path(base_dir, valid_id)?;
    let path = dir.join(safe_name);
    if !path.is_file() {
        return Err(TrackerError::ItemNotFound(safe_name.to_string()));
    }
    let canon_dir = dir
        .canonicalize()
        .map_err(|err| TrackerError::ProviderFailure(err.to_string()))?;
    let canon_path = path
        .canonicalize()
        .map_err(|err| TrackerError::ProviderFailure(err.to_string()))?;
    if !canon_path.starts_with(&canon_dir) {
        return Err(TrackerError::ProviderFailure(
            "attachment path escapes task directory".to_string(),
        ));
    }
    Ok(canon_path)
}

pub fn delete_task_attachment(
    base_dir: &Path,
    item_id: &str,
    filename: &str,
) -> Result<TaskSpec, TrackerError> {
    let valid_id = validate_tracker_item_id(item_id)?;
    let safe_name = validate_single_segment_id(filename, "filename")
        .map_err(|err| TrackerError::ProviderFailure(err.to_string()))?;
    if let Ok(path) = read_task_attachment_path(base_dir, valid_id, safe_name) {
        let _ = fs::remove_file(path);
    }
    let mut spec = load_task_spec(base_dir, valid_id);
    spec.attachments.retain(|att| att.filename != safe_name);
    spec.updated_at = Utc::now().to_rfc3339();
    persist_spec_atomic(base_dir, valid_id, &spec)?;
    Ok(spec)
}

/// Format rich task spec details into a compact prompt section for agent dispatch.
#[must_use]
pub fn format_spec_context(spec: &TaskSpec) -> String {
    let mut sections = Vec::new();
    let notes = spec.notes.trim();
    if !notes.is_empty() {
        sections.push(format!("Detailed prompt / notes:\n{notes}"));
    }
    if !spec.links.is_empty() {
        let mut lines = vec!["Reference links:".to_string()];
        for link in &spec.links {
            if link.label.trim().is_empty() {
                lines.push(format!("- {}", link.url));
            } else {
                lines.push(format!("- {}: {}", link.label.trim(), link.url));
            }
        }
        sections.push(lines.join("\n"));
    }
    if !spec.attachments.is_empty() {
        let mut lines = vec!["Attached files (local paths for inspection):".to_string()];
        for att in &spec.attachments {
            lines.push(format!("- {} ({}): {}", att.filename, att.mime_type, att.file_path));
        }
        sections.push(lines.join("\n"));
    }
    sections.join("\n\n")
}

#[must_use]
pub fn guess_mime_type(name: &str) -> &'static str {
    match Path::new(name)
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
        Some("mp4" | "m4v") => "video/mp4",
        Some("mov") => "video/quicktime",
        Some("pdf") => "application/pdf",
        Some("md" | "txt" | "log" | "csv") => "text/plain; charset=utf-8",
        Some("json") => "application/json",
        _ => "application/octet-stream",
    }
}

fn persist_spec_atomic(base_dir: &Path, item_id: &str, spec: &TaskSpec) -> Result<(), TrackerError> {
    fs::create_dir_all(base_dir).map_err(|err| {
        TrackerError::ProviderFailure(format!("failed to create task_specs directory: {err}"))
    })?;
    let path = spec_file_path(base_dir, item_id)?;
    let tmp = base_dir.join(format!("{item_id}.json.tmp"));
    let json = serde_json::to_string_pretty(spec).map_err(|err| {
        TrackerError::ProviderFailure(format!("failed to serialize task spec: {err}"))
    })?;
    fs::write(&tmp, json).map_err(|err| {
        TrackerError::ProviderFailure(format!("failed to write temp task spec: {err}"))
    })?;
    fs::rename(&tmp, &path).map_err(|err| {
        TrackerError::ProviderFailure(format!("failed to commit task spec: {err}"))
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn validates_link_schemes_and_persists_spec_with_attachments() {
        let tmp = TempDir::new().expect("temp dir");
        assert!(validate_task_link_url("https://example.com/ref").is_ok());
        assert!(validate_task_link_url("javascript:alert(1)").is_err());
        assert!(validate_task_link_url("file:///etc/passwd").is_err());

        let saved = save_task_spec_metadata(
            tmp.path(),
            "APP-19",
            "Update dashboard spacing and add empty state".to_string(),
            vec![TaskLink {
                id: String::new(),
                url: "https://example.com/mockup".to_string(),
                label: "Visual reference".to_string(),
            }],
        )
        .expect("save spec");
        assert_eq!(saved.links.len(), 1);

        let att = save_task_attachment(tmp.path(), "APP-19", "mockup.png", b"\x89PNGfake")
            .expect("save attachment");
        assert_eq!(att.mime_type, "image/png");
        assert!(Path::new(&att.file_path).is_file());

        let summary = load_task_spec_summary(tmp.path(), "APP-19");
        assert!(summary.has_notes);
        assert_eq!(summary.link_count, 1);
        assert_eq!(summary.attachment_count, 1);

        let loaded = load_task_spec(tmp.path(), "APP-19");
        let ctx = format_spec_context(&loaded);
        assert!(ctx.contains("Update dashboard spacing"));
        assert!(ctx.contains("https://example.com/mockup"));
        assert!(ctx.contains(&att.filename));

        assert!(read_task_attachment_path(tmp.path(), "APP-19", "../secret.txt").is_err());

        let after_del = delete_task_attachment(tmp.path(), "APP-19", &att.filename).expect("delete");
        assert!(after_del.attachments.is_empty());
    }
}
