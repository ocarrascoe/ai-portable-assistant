use async_trait::async_trait;
use reqwest::{Client, RequestBuilder};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::config::BrokerConfig;
use crate::providers::tracker::{
    TaskTrackerProvider, TrackerError, TrackerItem, build_http_client, check_http_status,
    format_dispatch_prompt, map_transport_err, validate_tracker_item_id,
};

const NOTION_API_BASE: &str = "https://api.notion.com";
const NOTION_VERSION: &str = "2022-06-28";

#[derive(Debug, Deserialize)]
struct NotionQueryResponse {
    #[serde(default)]
    results: Vec<Value>,
}

pub struct NotionProvider {
    api_token: String,
    database_id: String,
    base_url: String,
    enterprise_safe: bool,
    client: Client,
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
        enterprise_safe: bool,
    ) -> Self {
        Self {
            api_token: api_token.trim().to_string(),
            database_id: database_id.trim().to_string(),
            base_url: base_url.trim().trim_end_matches('/').to_string(),
            enterprise_safe,
            client: build_http_client(),
        }
    }

    fn ensure_allowed(&self) -> Result<(), TrackerError> {
        if self.enterprise_safe {
            return Err(TrackerError::Disabled);
        }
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
            status = "Unknown".to_string();
        }
        if priority.is_empty() {
            priority = "Medium".to_string();
        }

        Some(TrackerItem {
            id,
            key,
            summary,
            status,
            priority,
            description: None,
            url,
            provider: self.provider_id().to_string(),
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
        let resp = self
            .apply_headers(self.client.post(url))
            .json(&json!({}))
            .send()
            .await
            .map_err(|err| map_transport_err("notion", err))?;

        let resp = check_http_status("notion", None, resp).await?;
        let parsed: NotionQueryResponse = resp.json().await.map_err(|err| {
            TrackerError::ProviderFailure(format!("invalid notion query JSON: {err}"))
        })?;

        Ok(parsed
            .results
            .iter()
            .filter_map(|page| self.parse_page(page))
            .collect())
    }

    async fn transition_item(&self, id: &str, status: &str) -> Result<TrackerItem, TrackerError> {
        self.ensure_allowed()?;
        let valid_id = validate_tracker_item_id(id)?;
        let target_status = status.trim();
        if target_status.is_empty() {
            return Err(TrackerError::InvalidStatus(status.to_string()));
        }

        let url = format!("{}/v1/pages/{valid_id}", self.base_url);
        let body = json!({
            "properties": {
                "Status": {
                    "status": {
                        "name": target_status
                    }
                }
            }
        });

        let resp = self
            .apply_headers(self.client.patch(url))
            .json(&body)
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

    async fn build_dispatch_prompt(&self, id: &str) -> Result<String, TrackerError> {
        let item = self.fetch_page(id).await?;
        Ok(format_dispatch_prompt(&item))
    }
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
