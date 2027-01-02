use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use async_trait::async_trait;

use crate::config::{BrokerConfig, SecurityProfile};
use crate::providers::tracker::{
    CreateTrackerItemRequest, TaskTrackerProvider, TrackerError, TrackerItem,
    format_dispatch_prompt, validate_tracker_item_id,
};
use crate::security::resolve_safe_workspace;

#[derive(Debug, Clone, Copy)]
struct TableColumns {
    id: usize,
    status: usize,
    priority: Option<usize>,
    summary: usize,
    description: Option<usize>,
}

pub struct LocalMarkdownProvider {
    roadmap_path: PathBuf,
    allowed_workspaces: Vec<PathBuf>,
    profile: SecurityProfile,
}

const MAX_DISCOVERY_DEPTH: usize = 4;
const SKIP_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    ".venv",
    "venv",
    "dist",
    "build",
    "Pods",
    ".expo",
    "DerivedData",
];

impl LocalMarkdownProvider {
    #[must_use]
    pub fn from_config(config: &BrokerConfig) -> Self {
        let raw = config.local_roadmap_path.to_string_lossy();
        let trimmed = raw.trim();
        let candidate = if trimmed.eq_ignore_ascii_case("auto") || trimmed.contains(',') {
            PathBuf::from(trimmed)
        } else if config.local_roadmap_path.is_relative()
            && let Some(root) = config.allowed_workspaces.first()
        {
            root.join(&config.local_roadmap_path)
        } else {
            config.local_roadmap_path.clone()
        };

        Self {
            roadmap_path: candidate,
            allowed_workspaces: config.allowed_workspaces.clone(),
            profile: config.profile,
        }
    }

    #[must_use]
    pub fn new(roadmap_path: PathBuf) -> Self {
        Self {
            roadmap_path,
            allowed_workspaces: Vec::new(),
            profile: SecurityProfile::Personal,
        }
    }

    fn validate_file(&self, path: &Path) -> Result<PathBuf, TrackerError> {
        if self.profile.is_enterprise_safe() || !self.allowed_workspaces.is_empty() {
            return resolve_safe_workspace(&self.allowed_workspaces, path)
                .map_err(|err| TrackerError::ProviderFailure(err.to_string()));
        }
        Ok(path.to_path_buf())
    }

    fn discover_roadmaps(&self) -> Result<Vec<PathBuf>, TrackerError> {
        let raw = self.roadmap_path.to_string_lossy();
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Err(TrackerError::NotConfigured(
                "local_roadmap_path is not configured".to_string(),
            ));
        }

        let mut results = Vec::new();
        let mut seen = HashSet::new();

        if trimmed.eq_ignore_ascii_case("auto") {
            if self.allowed_workspaces.is_empty() {
                return Err(TrackerError::NotConfigured(
                    "allowed_workspaces is empty; cannot auto-discover ROADMAP.md".to_string(),
                ));
            }
            for root in &self.allowed_workspaces {
                collect_roadmaps_in_dir(root, 0, &mut results, &mut seen);
            }
            results.sort();
            return Ok(results
                .into_iter()
                .filter_map(|p| self.validate_file(&p).ok())
                .collect());
        }

        if trimmed.contains(',') {
            for part in trimmed.split(',') {
                let p = part.trim();
                if p.is_empty() {
                    continue;
                }
                let candidate = {
                    let path = PathBuf::from(p);
                    if path.is_relative()
                        && let Some(root) = self.allowed_workspaces.first()
                    {
                        root.join(path)
                    } else {
                        path
                    }
                };
                if let Ok(valid) = self.validate_file(&candidate)
                    && valid.is_file()
                    && seen.insert(valid.clone())
                {
                    results.push(valid);
                }
            }
            return Ok(results);
        }

        if self.roadmap_path.is_dir() {
            collect_roadmaps_in_dir(&self.roadmap_path, 0, &mut results, &mut seen);
            results.sort();
            return Ok(results
                .into_iter()
                .filter_map(|p| self.validate_file(&p).ok())
                .collect());
        }

        let single = self.validate_file(&self.roadmap_path)?;
        Ok(vec![single])
    }

    fn read_all_markdown(&self) -> Result<Vec<(PathBuf, String)>, TrackerError> {
        let paths = self.discover_roadmaps()?;
        if paths.is_empty() {
            return Err(TrackerError::NotConfigured(
                "no ROADMAP.md files found".to_string(),
            ));
        }

        let mut loaded = Vec::with_capacity(paths.len());
        let multi = paths.len() > 1;
        for path in paths {
            match fs::read_to_string(&path) {
                Ok(content) => loaded.push((path, content)),
                Err(err) if multi && err.kind() == std::io::ErrorKind::NotFound => continue,
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                    return Err(TrackerError::NotConfigured(format!(
                        "roadmap file not found at {}",
                        path.display()
                    )));
                }
                Err(err) => {
                    return Err(TrackerError::ProviderFailure(format!(
                        "failed to read roadmap file: {err}"
                    )));
                }
            }
        }
        Ok(loaded)
    }
}

fn collect_roadmaps_in_dir(
    dir: &Path,
    depth: usize,
    out: &mut Vec<PathBuf>,
    seen: &mut HashSet<PathBuf>,
) {
    if depth > MAX_DISCOVERY_DEPTH {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        if file_type.is_file() {
            if path.file_name().and_then(|n| n.to_str()) == Some("ROADMAP.md") {
                let canon = path.canonicalize().unwrap_or_else(|_| path.clone());
                if seen.insert(canon.clone()) {
                    out.push(canon);
                }
            }
        } else if file_type.is_dir() {
            let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if !name.is_empty() && !SKIP_DIRS.contains(&name) && !name.starts_with('.') {
                collect_roadmaps_in_dir(&path, depth + 1, out, seen);
            }
        }
    }
}

#[async_trait]
impl TaskTrackerProvider for LocalMarkdownProvider {
    fn provider_id(&self) -> &'static str {
        "local_markdown"
    }

    async fn list_items(&self) -> Result<Vec<TrackerItem>, TrackerError> {
        let docs = self.read_all_markdown()?;
        let mut all_items = Vec::new();
        let mut seen_ids = HashSet::new();
        for (_, content) in docs {
            for item in parse_markdown_items(&content) {
                if seen_ids.insert(item.id.to_ascii_lowercase()) {
                    all_items.push(item);
                }
            }
        }
        Ok(all_items)
    }

    async fn transition_item(&self, id: &str, status: &str) -> Result<TrackerItem, TrackerError> {
        let valid_id = validate_tracker_item_id(id)?;
        let target_status = status.trim();
        if target_status.is_empty() || target_status.contains('|') {
            return Err(TrackerError::InvalidStatus(status.to_string()));
        }

        let docs = self.read_all_markdown()?;
        for (path, content) in docs {
            match update_row_status(&content, valid_id, target_status) {
                Ok((updated_content, updated_item)) => {
                    fs::write(&path, updated_content).map_err(|err| {
                        TrackerError::ProviderFailure(format!(
                            "failed to write roadmap file: {err}"
                        ))
                    })?;
                    return Ok(updated_item);
                }
                Err(TrackerError::ItemNotFound(_)) => continue,
                Err(err) => return Err(err),
            }
        }
        Err(TrackerError::ItemNotFound(valid_id.to_string()))
    }

    async fn build_dispatch_prompt(&self, id: &str) -> Result<String, TrackerError> {
        let valid_id = validate_tracker_item_id(id)?;
        let items = self.list_items().await?;
        let item = items
            .into_iter()
            .find(|item| item.id.eq_ignore_ascii_case(valid_id))
            .ok_or_else(|| TrackerError::ItemNotFound(valid_id.to_string()))?;
        Ok(format_dispatch_prompt(&item))
    }

    async fn create_item(
        &self,
        req: CreateTrackerItemRequest,
    ) -> Result<TrackerItem, TrackerError> {
        let prefix = req.project_prefix.trim().to_ascii_uppercase();
        if prefix.is_empty()
            || prefix.len() > 10
            || !prefix.chars().all(|c| c.is_ascii_alphanumeric())
        {
            return Err(TrackerError::InvalidItemId(prefix));
        }
        let summary = sanitize_cell(&req.summary);
        if summary.is_empty() {
            return Err(TrackerError::ProviderFailure(
                "task summary cannot be empty".to_string(),
            ));
        }
        let priority = sanitize_cell(req.priority.as_deref().unwrap_or("P1 - High"));
        let phase = sanitize_cell(req.phase.as_deref().unwrap_or("General"));
        let criteria = sanitize_cell(
            req.criteria
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("Defined in attached task spec"),
        );

        let docs = self.read_all_markdown()?;
        let mut target_doc: Option<(PathBuf, String, u32, usize)> = None;
        for (path, content) in docs {
            let items = parse_markdown_items(&content);
            let mut max_num: Option<u32> = None;
            let mut pad_width = 2usize;
            for item in &items {
                if let Some((p, n_str)) = item.id.split_once('-')
                    && p.eq_ignore_ascii_case(&prefix)
                    && let Ok(n) = n_str.parse::<u32>()
                {
                    pad_width = pad_width.max(n_str.len());
                    max_num = Some(max_num.map_or(n, |cur| cur.max(n)));
                }
            }
            if let Some(m) = max_num {
                target_doc = Some((path, content, m, pad_width));
                break;
            }
        }

        let Some((path, content, max_num, pad_width)) = target_doc else {
            return Err(TrackerError::ItemNotFound(format!(
                "no ROADMAP.md found matching project prefix '{prefix}'"
            )));
        };

        let next_num = max_num + 1;
        let new_id = format!("{prefix}-{next_num:0width$}", width = pad_width);
        let new_row = format!(
            "| {new_id} | Todo | {priority} | Now | {phase} | {summary} | {criteria} |"
        );

        let updated = append_row_to_roadmap_table(&content, &new_row);
        let tmp = path.with_extension("md.tmp");
        fs::write(&tmp, &updated).map_err(|err| {
            TrackerError::ProviderFailure(format!("failed to write temp roadmap file: {err}"))
        })?;
        fs::rename(&tmp, &path).map_err(|err| {
            TrackerError::ProviderFailure(format!("failed to commit roadmap file: {err}"))
        })?;

        Ok(TrackerItem {
            id: new_id.clone(),
            key: new_id,
            summary,
            status: "Todo".to_string(),
            priority,
            description: Some(criteria),
            url: None,
            provider: "local_markdown".to_string(),
            has_notes: false,
            link_count: 0,
            attachment_count: 0,
        })
    }
}

fn sanitize_cell(raw: &str) -> String {
    raw.replace('|', "/")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn append_row_to_roadmap_table(content: &str, new_row: &str) -> String {
    let had_trailing_newline = content.ends_with('\n');
    let mut lines: Vec<String> = content.lines().map(ToString::to_string).collect();
    let mut active_cols: Option<TableColumns> = None;
    let mut last_table_row_idx: Option<usize> = None;

    for (idx, line) in lines.iter().enumerate() {
        let Some(cells) = split_table_row(line) else {
            if active_cols.is_some() {
                active_cols = None;
            }
            continue;
        };
        if is_separator_row(&cells) {
            continue;
        }
        if active_cols.is_none() {
            active_cols = detect_columns(&cells);
            continue;
        }
        last_table_row_idx = Some(idx);
    }

    if let Some(insert_after) = last_table_row_idx {
        lines.insert(insert_after + 1, new_row.to_string());
    } else {
        lines.push(new_row.to_string());
    }

    let mut out = lines.join("\n");
    if had_trailing_newline || !out.ends_with('\n') {
        out.push('\n');
    }
    out
}

fn split_table_row(line: &str) -> Option<Vec<String>> {
    let trimmed = line.trim();
    if !trimmed.starts_with('|') || !trimmed.ends_with('|') {
        return None;
    }
    let inner = &trimmed[1..trimmed.len() - 1];
    Some(
        inner
            .split('|')
            .map(|cell| cell.trim().to_string())
            .collect(),
    )
}

fn is_separator_row(cells: &[String]) -> bool {
    !cells.is_empty()
        && cells
            .iter()
            .all(|cell| !cell.is_empty() && cell.chars().all(|c| c == '-' || c == ':' || c == ' '))
}

fn detect_columns(header: &[String]) -> Option<TableColumns> {
    if header.len() < 3 {
        return None;
    }

    let mut id_col = None;
    let mut status_col = None;
    let mut priority_col = None;
    let mut summary_col = None;
    let mut description_col = None;

    for (idx, raw) in header.iter().enumerate() {
        let lower = raw.trim().to_ascii_lowercase();
        match lower.as_str() {
            "id" | "key" => id_col.get_or_insert(idx),
            "status" | "estado" => status_col.get_or_insert(idx),
            "priority" | "prioridad" => priority_col.get_or_insert(idx),
            "task" | "tarea" | "summary" | "title" => summary_col.get_or_insert(idx),
            "criteria" | "criterio" | "description" | "details" => {
                description_col.get_or_insert(idx)
            }
            _ => continue,
        };
    }

    let id = id_col?;
    let status = status_col?;
    let summary = summary_col.unwrap_or(if header.len() > 3 { 3 } else { 2 });

    Some(TableColumns {
        id,
        status,
        priority: priority_col,
        summary,
        description: description_col,
    })
}

fn build_item_from_cells(cols: TableColumns, cells: &[String]) -> Option<TrackerItem> {
    let id = cells.get(cols.id)?.trim().to_string();
    if id.is_empty() {
        return None;
    }
    let status = cells.get(cols.status)?.trim().to_string();
    let priority = cols
        .priority
        .and_then(|idx| cells.get(idx))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Medium".to_string());
    let summary = cells
        .get(cols.summary)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| id.clone());
    let description = cols
        .description
        .and_then(|idx| cells.get(idx))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    Some(TrackerItem {
        id: id.clone(),
        key: id,
        summary,
        status,
        priority,
        description,
        url: None,
        provider: "local_markdown".to_string(),
        has_notes: false,
        link_count: 0,
        attachment_count: 0,
    })
}

fn parse_markdown_items(content: &str) -> Vec<TrackerItem> {
    let mut items = Vec::new();
    let mut active_cols: Option<TableColumns> = None;

    for line in content.lines() {
        let Some(cells) = split_table_row(line) else {
            active_cols = None;
            continue;
        };

        if is_separator_row(&cells) {
            continue;
        }

        if active_cols.is_none() {
            active_cols = detect_columns(&cells);
            continue;
        }

        if let Some(cols) = active_cols
            && let Some(item) = build_item_from_cells(cols, &cells)
        {
            items.push(item);
        }
    }

    items
}

fn update_row_status(
    content: &str,
    target_id: &str,
    next_status: &str,
) -> Result<(String, TrackerItem), TrackerError> {
    let mut active_cols: Option<TableColumns> = None;
    let mut found_item: Option<TrackerItem> = None;
    let mut out_lines: Vec<String> = Vec::new();
    let had_trailing_newline = content.ends_with('\n');

    for line in content.lines() {
        let Some(mut cells) = split_table_row(line) else {
            active_cols = None;
            out_lines.push(line.to_string());
            continue;
        };

        if is_separator_row(&cells) {
            out_lines.push(line.to_string());
            continue;
        }

        if active_cols.is_none() {
            active_cols = detect_columns(&cells);
            out_lines.push(line.to_string());
            continue;
        }

        if found_item.is_none()
            && let Some(cols) = active_cols
            && cells
                .get(cols.id)
                .is_some_and(|cell| cell.trim().eq_ignore_ascii_case(target_id))
        {
            if let Some(status_cell) = cells.get_mut(cols.status) {
                *status_cell = next_status.to_string();
            }
            found_item = build_item_from_cells(cols, &cells);
            out_lines.push(format!("| {} |", cells.join(" | ")));
            continue;
        }

        out_lines.push(line.to_string());
    }

    let Some(item) = found_item else {
        return Err(TrackerError::ItemNotFound(target_id.to_string()));
    };

    let mut rendered = out_lines.join("\n");
    if had_trailing_newline {
        rendered.push('\n');
    }
    Ok((rendered, item))
}
