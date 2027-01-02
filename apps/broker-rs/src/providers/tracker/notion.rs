use async_trait::async_trait;
use chrono::Utc;
use reqwest::{Client, RequestBuilder};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use tokio::sync::RwLock;

use crate::config::BrokerConfig;
use crate::providers::tracker::{
    CreateTrackerItemRequest, TaskTrackerProvider, TrackerError, TrackerItem, build_http_client,
    check_http_status, format_dispatch_prompt, map_transport_err, validate_tracker_item_id,
};

const NOTION_API_BASE: &str = "https://api.notion.com";
const NOTION_VERSION: &str = "2022-06-28";

#[derive(Debug, Deserialize)]
struct NotionQueryResponse {
    #[serde(default)]
    results: Vec<Value>,
    #[serde(default)]
    has_more: bool,
    #[serde(default)]
    next_cursor: Option<String>,
}

#[derive(Debug, Clone)]
struct NotionSchema {
    title_prop: String,
    status_prop: String,
    status_is_select: bool,
    status_options: Vec<String>,
    priority_prop: Option<String>,
    id_prop: Option<String>,
    criteria_prop: Option<String>,
    phase_prop: Option<String>,
    updated_prop: Option<String>,
}

impl Default for NotionSchema {
    fn default() -> Self {
        Self {
            title_prop: "Name".to_string(),
            status_prop: "Status".to_string(),
            status_is_select: false,
            status_options: Vec::new(),
            priority_prop: Some("Priority".to_string()),
            id_prop: None,
            criteria_prop: None,
            phase_prop: None,
            updated_prop: None,
        }
    }
}

pub struct NotionProvider {
    api_token: String,
    database_id: String,
    base_url: String,
    client: Client,
    schema_cache: RwLock<Option<NotionSchema>>,
}

impl NotionProvider {
    #[must_use]
    pub fn from_config(config: &BrokerConfig) -> Self {
        Self::with_base_url(
            &config.notion_api_token,
            &config.notion_database_id,
            NOTION_API_BASE,
            config.profile.is_enterprise_safe(),
        )
    }

    #[must_use]
    pub fn with_base_url(
        api_token: &str,
        database_id: &str,
        base_url: &str,
        _enterprise_safe: bool,
    ) -> Self {
        Self {
            api_token: api_token.trim().to_string(),
            database_id: database_id.trim().to_string(),
            base_url: base_url.trim().trim_end_matches('/').to_string(),
            client: build_http_client(),
            schema_cache: RwLock::new(None),
        }
    }

    fn ensure_allowed(&self) -> Result<(), TrackerError> {
        if self.api_token.is_empty() {
            return Err(TrackerError::NotConfigured(
                "notion_api_token is not configured".to_string(),
            ));
        }
        Ok(())
    }

    fn apply_headers(&self, builder: RequestBuilder) -> RequestBuilder {
        builder
            .bearer_auth(&self.api_token)
            .header("Notion-Version", NOTION_VERSION)
    }

    async fn get_schema(&self) -> NotionSchema {
        if let Some(cached) = self.schema_cache.read().await.clone() {
            return cached;
        }
        let detected = self.fetch_schema().await.unwrap_or_default();
        *self.schema_cache.write().await = Some(detected.clone());
        detected
    }

    async fn fetch_schema(&self) -> Option<NotionSchema> {
        if self.database_id.is_empty() {
            return None;
        }
        let url = format!("{}/v1/databases/{}", self.base_url, self.database_id);
        let resp = self.apply_headers(self.client.get(url)).send().await.ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let db: Value = resp.json().await.ok()?;
        let props = db.get("properties")?.as_object()?;

        let mut schema = NotionSchema::default();
        let mut found_status = false;

        for (name, val) in props {
            let prop_type = val.get("type").and_then(Value::as_str).unwrap_or_default();
            let lower = name.to_ascii_lowercase();

            if prop_type == "title" {
                schema.title_prop.clone_from(name);
            } else if matches!(lower.as_str(), "estado" | "status") && !found_status {
                schema.status_prop.clone_from(name);
                schema.status_is_select = prop_type == "select";
                schema.status_options = extract_option_names(val, prop_type);
                found_status = true;
            } else if matches!(lower.as_str(), "prioridad" | "priority") {
                schema.priority_prop = Some(name.clone());
            } else if matches!(lower.as_str(), "id" | "key") {
                schema.id_prop = Some(name.clone());
            } else if matches!(lower.as_str(), "criterio" | "description" | "descripcion") {
                schema.criteria_prop = Some(name.clone());
            } else if matches!(lower.as_str(), "fase" | "phase") {
                schema.phase_prop = Some(name.clone());
            } else if matches!(lower.as_str(), "actualizado" | "updated") && prop_type == "date" {
                schema.updated_prop = Some(name.clone());
            }
        }
        Some(schema)
    }

    fn parse_page(&self, page: &Value) -> Option<TrackerItem> {
        let id = page.get("id")?.as_str()?.to_string();
        let url = page
            .get("url")
            .and_then(Value::as_str)
            .map(ToString::to_string);
        let props = page.get("properties").and_then(Value::as_object);

        let mut summary = String::new();
        let mut status = String::new();
        let mut priority = String::new();
        let mut key = String::new();
        let mut criteria = String::new();
        let mut phase = String::new();

        if let Some(props_map) = props {
            for (name, val) in props_map {
                let prop_type = val.get("type").and_then(Value::as_str).unwrap_or_default();
                let lower = name.to_ascii_lowercase();

                if prop_type == "title" && summary.is_empty() {
                    summary = extract_rich_text_array(val.get("title"));
                } else if matches!(lower.as_str(), "status" | "estado") && status.is_empty() {
                    status = extract_status_or_select(val);
                } else if matches!(lower.as_str(), "priority" | "prioridad") && priority.is_empty()
                {
                    priority = extract_status_or_select(val);
                } else if matches!(lower.as_str(), "id" | "key") && key.is_empty() {
                    key = extract_key_value(val);
                } else if matches!(lower.as_str(), "criterio" | "description" | "descripcion")
                    && criteria.is_empty()
                {
                    criteria = extract_rich_text_array(val.get("rich_text"));
                } else if matches!(lower.as_str(), "fase" | "phase") && phase.is_empty() {
                    phase = extract_rich_text_array(val.get("rich_text"));
                }
            }
        }

        if key.is_empty() {
            key.clone_from(&id);
        }
        if summary.is_empty() {
            summary = "Untitled task".to_string();
        }
        if status.is_empty() {
            status = "Todo".to_string();
        }
        if priority.is_empty() {
            priority = "Medium".to_string();
        }
        let description = match (phase.is_empty(), criteria.is_empty()) {
            (false, false) => Some(format!("{phase} - {criteria}")),
            (true, false) => Some(criteria),
            (false, true) => Some(phase),
            (true, true) => None,
        };

        Some(TrackerItem {
            id,
            key,
            summary,
            status,
            priority,
            description,
            url,
            provider: self.provider_id().to_string(),
            has_notes: false,
            link_count: 0,
            attachment_count: 0,
        })
    }

    async fn fetch_page(&self, id: &str) -> Result<TrackerItem, TrackerError> {
        self.ensure_allowed()?;
        let valid_id = validate_tracker_item_id(id)?;

        let url = format!("{}/v1/pages/{valid_id}", self.base_url);
        let resp = self
            .apply_headers(self.client.get(url))
            .send()
            .await
            .map_err(|err| map_transport_err("notion", err))?;

        let resp = check_http_status("notion", Some(valid_id), resp).await?;
        let page: Value = resp.json().await.map_err(|err| {
            TrackerError::ProviderFailure(format!("invalid notion page JSON: {err}"))
        })?;

        self.parse_page(&page)
            .ok_or_else(|| TrackerError::ProviderFailure("notion page missing id".to_string()))
    }
}

#[async_trait]
impl TaskTrackerProvider for NotionProvider {
    fn provider_id(&self) -> &'static str {
        "notion"
    }

    async fn list_items(&self) -> Result<Vec<TrackerItem>, TrackerError> {
        self.ensure_allowed()?;
        if self.database_id.is_empty() {
            return Err(TrackerError::NotConfigured(
                "notion_database_id is not configured".to_string(),
            ));
        }

        let url = format!("{}/v1/databases/{}/query", self.base_url, self.database_id);
        let mut items = Vec::new();
        let mut cursor: Option<String> = None;

        loop {
            let mut body = json!({ "page_size": 100 });
            if let Some(c) = cursor.as_deref() {
                body["start_cursor"] = json!(c);
            }

            let resp = self
                .apply_headers(self.client.post(&url))
                .json(&body)
                .send()
                .await
                .map_err(|err| map_transport_err("notion", err))?;

            let resp = check_http_status("notion", None, resp).await?;
            let parsed: NotionQueryResponse = resp.json().await.map_err(|err| {
                TrackerError::ProviderFailure(format!("invalid notion query JSON: {err}"))
            })?;

            items.extend(parsed.results.iter().filter_map(|page| self.parse_page(page)));

            if !parsed.has_more {
                break;
            }
            match parsed.next_cursor {
                Some(next) if !next.is_empty() && cursor.as_deref() != Some(next.as_str()) => {
                    cursor = Some(next);
                }
                _ => break,
            }
        }

        Ok(items)
    }

    async fn transition_item(&self, id: &str, status: &str) -> Result<TrackerItem, TrackerError> {
        self.ensure_allowed()?;
        let valid_id = validate_tracker_item_id(id)?;
        let raw_status = status.trim();
        if raw_status.is_empty() {
            return Err(TrackerError::InvalidStatus(status.to_string()));
        }

        let schema = self.get_schema().await;
        let mapped_status = resolve_status_option(raw_status, &schema.status_options);
        let prop_value = if schema.status_is_select {
            json!({ "select": { "name": mapped_status } })
        } else {
            json!({ "status": { "name": mapped_status } })
        };

        let mut props = Map::new();
        props.insert(schema.status_prop.clone(), prop_value);
        if let Some(updated_prop) = schema.updated_prop.as_deref() {
            props.insert(
                updated_prop.to_string(),
                json!({ "date": { "start": Utc::now().format("%Y-%m-%d").to_string() } }),
            );
        }

        let url = format!("{}/v1/pages/{valid_id}", self.base_url);
        let resp = self
            .apply_headers(self.client.patch(url))
            .json(&json!({ "properties": props }))
            .send()
            .await
            .map_err(|err| map_transport_err("notion", err))?;

        let resp = check_http_status("notion", Some(valid_id), resp).await?;
        let page: Value = resp.json().await.map_err(|err| {
            TrackerError::ProviderFailure(format!("invalid notion patch JSON: {err}"))
        })?;

        self.parse_page(&page)
            .ok_or_else(|| TrackerError::ProviderFailure("notion page missing id".to_string()))
    }

    async fn create_item(
        &self,
        req: CreateTrackerItemRequest,
    ) -> Result<TrackerItem, TrackerError> {
        self.ensure_allowed()?;
        if self.database_id.is_empty() {
            return Err(TrackerError::NotConfigured(
                "notion_database_id is not configured".to_string(),
            ));
        }

        let prefix = req.project_prefix.trim().to_ascii_uppercase();
        if prefix.is_empty()
            || prefix.len() > 10
            || !prefix.chars().all(|c| c.is_ascii_alphanumeric())
        {
            return Err(TrackerError::InvalidItemId(prefix));
        }
        let summary = req.summary.trim();
        if summary.is_empty() {
            return Err(TrackerError::ProviderFailure(
                "task summary cannot be empty".to_string(),
            ));
        }

        let schema = self.get_schema().await;
        let existing = self.list_items().await.unwrap_or_default();
        let next_key = next_prefixed_key(&prefix, &existing);

        let mut props = Map::new();
        props.insert(
            schema.title_prop.clone(),
            json!({ "title": [{ "text": { "content": summary } }] }),
        );
        if let Some(id_prop) = schema.id_prop.as_deref() {
            props.insert(id_prop.to_string(), rich_text_prop(&next_key));
        }
        let initial_status = resolve_status_option("Todo", &schema.status_options);
        props.insert(
            schema.status_prop.clone(),
            if schema.status_is_select {
                json!({ "select": { "name": initial_status } })
            } else {
                json!({ "status": { "name": initial_status } })
            },
        );
        if let Some(priority_prop) = schema.priority_prop.as_deref()
            && let Some(priority) = req.priority.as_deref().map(str::trim).filter(|s| !s.is_empty())
        {
            props.insert(
                priority_prop.to_string(),
                json!({ "select": { "name": priority } }),
            );
        }
        if let Some(phase_prop) = schema.phase_prop.as_deref()
            && let Some(phase) = req.phase.as_deref().map(str::trim).filter(|s| !s.is_empty())
        {
            props.insert(phase_prop.to_string(), rich_text_prop(phase));
        }
        if let Some(criteria_prop) = schema.criteria_prop.as_deref()
            && let Some(criteria) = req.criteria.as_deref().map(str::trim).filter(|s| !s.is_empty())
        {
            props.insert(criteria_prop.to_string(), rich_text_prop(criteria));
        }
        if let Some(updated_prop) = schema.updated_prop.as_deref() {
            props.insert(
                updated_prop.to_string(),
                json!({ "date": { "start": Utc::now().format("%Y-%m-%d").to_string() } }),
            );
        }

        let url = format!("{}/v1/pages", self.base_url);
        let body = json!({
            "parent": { "database_id": self.database_id },
            "properties": props,
        });
        let resp = self
            .apply_headers(self.client.post(url))
            .json(&body)
            .send()
            .await
            .map_err(|err| map_transport_err("notion", err))?;

        let resp = check_http_status("notion", None, resp).await?;
        let page: Value = resp.json().await.map_err(|err| {
            TrackerError::ProviderFailure(format!("invalid notion create JSON: {err}"))
        })?;

        self.parse_page(&page)
            .ok_or_else(|| TrackerError::ProviderFailure("notion page missing id".to_string()))
    }

    async fn build_dispatch_prompt(&self, id: &str) -> Result<String, TrackerError> {
        let item = self.fetch_page(id).await?;
        Ok(format_dispatch_prompt(&item))
    }
}

fn rich_text_prop(text: &str) -> Value {
    let clipped: String = text.chars().take(1_900).collect();
    json!({ "rich_text": [{ "text": { "content": clipped } }] })
}

fn extract_option_names(prop: &Value, prop_type: &str) -> Vec<String> {
    prop.get(prop_type)
        .and_then(|s| s.get("options"))
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|opt| opt.get("name").and_then(Value::as_str).map(ToString::to_string))
                .collect()
        })
        .unwrap_or_default()
}

fn resolve_status_option(raw: &str, options: &[String]) -> String {
    if options.is_empty() {
        return raw.to_string();
    }
    if let Some(exact) = options.iter().find(|o| o.eq_ignore_ascii_case(raw)) {
        return exact.clone();
    }
    let candidates: &[&str] = match raw.to_ascii_lowercase().as_str() {
        "todo" | "pending" | "pendiente" | "backlog" => &["Todo", "Pendiente", "Backlog"],
        "in progress" | "in_progress" | "en progreso" | "en curso" | "doing" => {
            &["In Progress", "En progreso"]
        }
        "done" | "hecho" | "hecha" | "completed" => &["Done", "Hecho"],
        "closed" | "archived" | "pausado" | "descartado" => &["Closed", "Pausado", "Done"],
        "blocked" | "bloqueado" => &["Blocked", "Bloqueado"],
        _ => &[],
    };
    for cand in candidates {
        if let Some(found) = options.iter().find(|o| o.eq_ignore_ascii_case(cand)) {
            return found.clone();
        }
    }
    raw.to_string()
}

fn next_prefixed_key(prefix: &str, existing: &[TrackerItem]) -> String {
    let mut max_num = 0u32;
    let mut width = 2usize;
    for item in existing {
        if let Some((p, n_str)) = item.key.split_once('-')
            && p.eq_ignore_ascii_case(prefix)
            && let Ok(n) = n_str.parse::<u32>()
        {
            width = width.max(n_str.len());
            max_num = max_num.max(n);
        }
    }
    format!("{prefix}-{:0width$}", max_num + 1, width = width)
}

fn extract_rich_text_array(val: Option<&Value>) -> String {
    let Some(items) = val.and_then(Value::as_array) else {
        return String::new();
    };
    items
        .iter()
        .filter_map(|node| node.get("plain_text").and_then(Value::as_str))
        .collect::<Vec<_>>()
        .join("")
        .trim()
        .to_string()
}

fn extract_status_or_select(val: &Value) -> String {
    val.get("status")
        .and_then(|s| s.get("name"))
        .and_then(Value::as_str)
        .or_else(|| {
            val.get("select")
                .and_then(|s| s.get("name"))
                .and_then(Value::as_str)
        })
        .unwrap_or_default()
        .trim()
        .to_string()
}

fn extract_key_value(val: &Value) -> String {
    if let Some(uid) = val.get("unique_id") {
        let prefix = uid.get("prefix").and_then(Value::as_str).unwrap_or("");
        if let Some(num) = uid.get("number").and_then(Value::as_u64) {
            return if prefix.is_empty() {
                num.to_string()
            } else {
                format!("{prefix}-{num}")
            };
        }
    }
    extract_rich_text_array(val.get("rich_text"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_status_names_to_database_options() {
        let opts = vec![
            "Pendiente".to_string(),
            "En progreso".to_string(),
            "Hecho".to_string(),
            "Closed".to_string(),
        ];
        assert_eq!(resolve_status_option("Todo", &opts), "Pendiente");
        assert_eq!(resolve_status_option("In Progress", &opts), "En progreso");
        assert_eq!(resolve_status_option("Done", &opts), "Hecho");
        assert_eq!(resolve_status_option("Closed", &opts), "Closed");
        assert_eq!(resolve_status_option("En progreso", &opts), "En progreso");
    }

    #[test]
    fn computes_next_prefixed_key() {
        let items = vec![
            TrackerItem {
                id: "uuid-1".to_string(),
                key: "APP-09".to_string(),
                summary: "a".to_string(),
                status: "Todo".to_string(),
                priority: "Medium".to_string(),
                description: None,
                url: None,
                provider: "notion".to_string(),
                has_notes: false,
                link_count: 0,
                attachment_count: 0,
            },
            TrackerItem {
                id: "uuid-2".to_string(),
                key: "APP-116".to_string(),
                summary: "b".to_string(),
                status: "Done".to_string(),
                priority: "High".to_string(),
                description: None,
                url: None,
                provider: "notion".to_string(),
                has_notes: false,
                link_count: 0,
                attachment_count: 0,
            },
        ];
        assert_eq!(next_prefixed_key("APP", &items), "APP-117");
        assert_eq!(next_prefixed_key("WEB", &items), "WEB-01");
    }
}
