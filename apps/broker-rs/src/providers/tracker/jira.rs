use async_trait::async_trait;
use reqwest::{Client, RequestBuilder};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::config::BrokerConfig;
use crate::providers::tracker::{
    TaskTrackerProvider, TrackerError, TrackerItem, build_http_client, check_http_status,
    format_dispatch_prompt, map_transport_err, validate_tracker_item_id,
};

const SEARCH_FIELDS: &str = "summary,status,priority,description";

#[derive(Debug, Deserialize)]
struct JiraSearchResponse {
    #[serde(default)]
    issues: Vec<JiraIssue>,
}

#[derive(Debug, Deserialize)]
struct JiraIssue {
    key: String,
    fields: JiraFields,
}

#[derive(Debug, Deserialize)]
struct JiraFields {
    #[serde(default)]
    summary: String,
    #[serde(default)]
    status: Option<JiraNamedField>,
    #[serde(default)]
    priority: Option<JiraNamedField>,
    #[serde(default)]
    description: Option<Value>,
}

#[derive(Debug, Deserialize)]
struct JiraNamedField {
    #[serde(default)]
    name: String,
}

#[derive(Debug, Deserialize)]
struct JiraTransitionsResponse {
    #[serde(default)]
    transitions: Vec<JiraTransition>,
}

#[derive(Debug, Deserialize)]
struct JiraTransition {
    id: String,
    name: String,
    #[serde(default)]
    to: Option<JiraNamedField>,
}

#[derive(Debug, Serialize)]
struct JiraTransitionPayload<'a> {
    transition: JiraTransitionRef<'a>,
}

#[derive(Debug, Serialize)]
struct JiraTransitionRef<'a> {
    id: &'a str,
}

pub struct JiraProvider {
    base_url: String,
    email: String,
    api_token: String,
    project_key: String,
    client: Client,
}

impl JiraProvider {
    #[must_use]
    pub fn from_config(config: &BrokerConfig) -> Self {
        Self::new(
            &config.jira_base_url,
            &config.jira_email,
            &config.jira_api_token,
            &config.jira_project_key,
        )
    }

    #[must_use]
    pub fn new(base_url: &str, email: &str, api_token: &str, project_key: &str) -> Self {
        Self {
            base_url: base_url.trim().trim_end_matches('/').to_string(),
            email: email.trim().to_string(),
            api_token: api_token.trim().to_string(),
            project_key: project_key.trim().to_string(),
            client: build_http_client(),
        }
    }

    fn endpoint(&self, path: &str) -> Result<String, TrackerError> {
        if self.base_url.is_empty() {
            return Err(TrackerError::NotConfigured(
                "jira_base_url is not configured".to_string(),
            ));
        }
        Ok(format!("{}{}", self.base_url, path))
    }

    fn apply_auth(&self, builder: RequestBuilder) -> RequestBuilder {
        if !self.email.is_empty() {
            builder.basic_auth(&self.email, Some(&self.api_token))
        } else if !self.api_token.is_empty() {
            builder.bearer_auth(&self.api_token)
        } else {
            builder
        }
    }

    fn parse_issue(&self, issue: JiraIssue) -> TrackerItem {
        let status = issue
            .fields
            .status
            .map(|s| s.name)
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "Unknown".to_string());
        let priority = issue
            .fields
            .priority
            .map(|p| p.name)
            .filter(|p| !p.trim().is_empty())
            .unwrap_or_else(|| "Medium".to_string());
        let description = extract_description(issue.fields.description.as_ref());
        let url = Some(format!("{}/browse/{}", self.base_url, issue.key));

        TrackerItem {
            id: issue.key.clone(),
            key: issue.key,
            summary: issue.fields.summary,
            status,
            priority,
            description,
            url,
            provider: self.provider_id().to_string(),
            has_notes: false,
            link_count: 0,
            attachment_count: 0,
        }
    }

    async fn fetch_issue(&self, id: &str) -> Result<TrackerItem, TrackerError> {
        let valid_id = validate_tracker_item_id(id)?;
        let url = self.endpoint(&format!(
            "/rest/api/3/issue/{valid_id}?fields={SEARCH_FIELDS}"
        ))?;
        let resp = self
            .apply_auth(self.client.get(url))
            .send()
            .await
            .map_err(|err| map_transport_err("jira", err))?;

        let resp = check_http_status("jira", Some(valid_id), resp).await?;
        let issue: JiraIssue = resp.json().await.map_err(|err| {
            TrackerError::ProviderFailure(format!("invalid jira issue JSON: {err}"))
        })?;
        Ok(self.parse_issue(issue))
    }
}

#[async_trait]
impl TaskTrackerProvider for JiraProvider {
    fn provider_id(&self) -> &'static str {
        "jira"
    }

    async fn list_items(&self) -> Result<Vec<TrackerItem>, TrackerError> {
        let url = self.endpoint("/rest/api/3/search")?;
        let jql = if self.project_key.is_empty() {
            "ORDER BY updated DESC".to_string()
        } else {
            format!("project = {} ORDER BY updated DESC", self.project_key)
        };

        let resp = self
            .apply_auth(
                self.client
                    .get(url)
                    .query(&[("jql", jql.as_str()), ("fields", SEARCH_FIELDS)]),
            )
            .send()
            .await
            .map_err(|err| map_transport_err("jira", err))?;

        let resp = check_http_status("jira", None, resp).await?;
        let parsed: JiraSearchResponse = resp.json().await.map_err(|err| {
            TrackerError::ProviderFailure(format!("invalid jira search JSON: {err}"))
        })?;

        Ok(parsed
            .issues
            .into_iter()
            .map(|issue| self.parse_issue(issue))
            .collect())
    }

    async fn transition_item(&self, id: &str, status: &str) -> Result<TrackerItem, TrackerError> {
        let valid_id = validate_tracker_item_id(id)?;
        let target_status = status.trim();
        if target_status.is_empty() {
            return Err(TrackerError::InvalidStatus(status.to_string()));
        }

        let transitions_url =
            self.endpoint(&format!("/rest/api/3/issue/{valid_id}/transitions"))?;
        let resp = self
            .apply_auth(self.client.get(&transitions_url))
            .send()
            .await
            .map_err(|err| map_transport_err("jira", err))?;

        let resp = check_http_status("jira", Some(valid_id), resp).await?;
        let parsed: JiraTransitionsResponse = resp.json().await.map_err(|err| {
            TrackerError::ProviderFailure(format!("invalid jira transitions JSON: {err}"))
        })?;

        let matched = parsed.transitions.into_iter().find(|tr| {
            tr.name.eq_ignore_ascii_case(target_status)
                || tr
                    .to
                    .as_ref()
                    .is_some_and(|to| to.name.eq_ignore_ascii_case(target_status))
        });

        let Some(transition) = matched else {
            return Err(TrackerError::InvalidStatus(target_status.to_string()));
        };

        let post_resp = self
            .apply_auth(self.client.post(&transitions_url))
            .json(&JiraTransitionPayload {
                transition: JiraTransitionRef { id: &transition.id },
            })
            .send()
            .await
            .map_err(|err| map_transport_err("jira", err))?;

        check_http_status("jira", Some(valid_id), post_resp).await?;
        self.fetch_issue(valid_id).await
    }

    async fn build_dispatch_prompt(&self, id: &str) -> Result<String, TrackerError> {
        let item = self.fetch_issue(id).await?;
        Ok(format_dispatch_prompt(&item))
    }
}

fn extract_description(value: Option<&Value>) -> Option<String> {
    let val = value?;
    match val {
        Value::Null => None,
        Value::String(s) => {
            let trimmed = s.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_string())
        }
        other => {
            let mut parts = Vec::new();
            collect_adf_text(other, &mut parts);
            let joined = parts.join(" ").trim().to_string();
            (!joined.is_empty()).then_some(joined)
        }
    }
}

fn collect_adf_text(value: &Value, out: &mut Vec<String>) {
    match value {
        Value::Object(map) => {
            if let Some(Value::String(text)) = map.get("text")
                && !text.trim().is_empty()
            {
                out.push(text.trim().to_string());
            }
            if let Some(content) = map.get("content") {
                collect_adf_text(content, out);
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_adf_text(item, out);
            }
        }
        _ => {}
    }
}
