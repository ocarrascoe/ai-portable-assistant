use std::fmt::Write as _;

use reqwest::header::CONTENT_TYPE;
use serde::Serialize;
use thiserror::Error;

use crate::config::{BrokerConfig, SecurityProfile};
use crate::providers::agent::AgentSession;

const MAX_PERSONAL_DETAIL_CHARS: usize = 160;
const DEFAULT_NTFY_BASE_URL: &str = "https://ntfy.sh";
const REDACTED_PLACEHOLDER: &str = "[REDACTED]";

const SECRET_KEY_NAMES: &[&str] = &[
    "token",
    "api_key",
    "apikey",
    "secret",
    "password",
    "passwd",
    "auth_token",
    "access_token",
    "refresh_token",
    "csrf_token",
    "private_key",
    "bridge_secret",
    "ntfy_token",
    "authorization",
];

const SECRET_TOKEN_PREFIXES: &[&str] = &[
    "sk-",
    "ghp_",
    "gho_",
    "ghu_",
    "ghs_",
    "ghr_",
    "github_pat_",
    "xoxb-",
    "xoxp-",
    "xoxa-",
    "xoxr-",
    "aipa_",
    "aipa_bridge_",
    "tk_",
    "ntn_",
    "secret_",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NotificationKind {
    Completion,
    Waiting,
}

#[derive(Debug, Error)]
pub enum NotificationError {
    #[error("ntfy HTTP request failed: {0}")]
    Http(#[from] reqwest::Error),
    #[error("ntfy server returned status {status}: {body}")]
    UnexpectedStatus {
        status: reqwest::StatusCode,
        body: String,
    },
    #[error("failed to serialize ntfy JSON payload: {0}")]
    Serialize(#[from] serde_json::Error),
}

#[derive(Debug, Serialize)]
struct NtfyAction {
    action: &'static str,
    label: &'static str,
    url: String,
}

#[derive(Debug, Serialize)]
struct NtfyPayload {
    topic: String,
    title: String,
    message: String,
    priority: u8,
    tags: Vec<&'static str>,
    click: String,
    actions: Vec<NtfyAction>,
}

/// Redact likely API keys, bearer tokens, URL credentials, and private keys while preserving UTF-8 text.
#[must_use]
pub fn redact_sensitive_text(input: &str) -> String {
    let without_pem = redact_pem_blocks(input);
    let without_url_creds = redact_url_credentials(&without_pem);
    redact_token_spans(&without_url_creds)
}

/// Format an outbound notification string according to the active security profile.
///
/// Under `SecurityProfile::EnterpriseSafe`, all prompts, code snippets, repo names,
/// and file paths are stripped (`Blind Push`). Under `SecurityProfile::Personal`,
/// a concise single-line redacted summary is preserved.
#[must_use]
pub fn format_notification_message(
    profile: SecurityProfile,
    session_label: &str,
    raw_detail: &str,
) -> String {
    match profile {
        SecurityProfile::EnterpriseSafe => format_blind_message(session_label),
        SecurityProfile::Personal => format_personal_message(session_label, raw_detail),
    }
}

/// Publish a UTF-8 JSON push notification to `ntfy` when `config.ntfy_topic` is configured.
pub async fn send_ntfy_notification(
    client: &reqwest::Client,
    config: &BrokerConfig,
    session: &AgentSession,
    kind: NotificationKind,
    raw_detail: &str,
) -> Result<(), NotificationError> {
    let Some(topic) = config
        .ntfy_topic
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    else {
        return Ok(());
    };

    let base_url = config
        .ntfy_base_url
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(DEFAULT_NTFY_BASE_URL)
        .trim_end_matches('/');

    let payload = build_ntfy_payload(config.profile, topic, session, kind, raw_detail);
    let body = serde_json::to_vec(&payload)?;

    let mut request = client
        .post(base_url)
        .header(CONTENT_TYPE, "application/json; charset=utf-8")
        .body(body);

    if let Some(token) = config
        .ntfy_token
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        request = request.bearer_auth(token);
    }

    let response = request.send().await?;
    let status = response.status();
    if !status.is_success() {
        let err_body = response.text().await.unwrap_or_default();
        return Err(NotificationError::UnexpectedStatus {
            status,
            body: err_body,
        });
    }

    Ok(())
}

fn build_ntfy_payload(
    profile: SecurityProfile,
    topic: &str,
    session: &AgentSession,
    kind: NotificationKind,
    raw_detail: &str,
) -> NtfyPayload {
    let (priority, tags) = match kind {
        NotificationKind::Waiting => (5, vec!["aipa", "waiting"]),
        NotificationKind::Completion => (4, vec!["aipa", "completed"]),
    };

    let (title, message, click, actions) = match profile {
        SecurityProfile::EnterpriseSafe => {
            let waiting_msg = format_notification_message(
                SecurityProfile::EnterpriseSafe,
                "ai-portable-assistant",
                raw_detail,
            );
            let message = match kind {
                NotificationKind::Waiting => waiting_msg,
                NotificationKind::Completion => "Task completed".to_string(),
            };
            let click = "aipa://open".to_string();
            let actions = vec![NtfyAction {
                action: "view",
                label: "Open AIPA",
                url: click.clone(),
            }];
            ("ai-portable-assistant".to_string(), message, click, actions)
        }
        SecurityProfile::Personal => {
            let kind_label = match kind {
                NotificationKind::Waiting => "Confirmation required",
                NotificationKind::Completion => "Task completed",
            };
            let title =
                format_notification_message(SecurityProfile::Personal, &session.title, kind_label);
            let detail = if raw_detail.trim().is_empty() {
                kind_label
            } else {
                raw_detail
            };
            let message =
                format_notification_message(SecurityProfile::Personal, &session.title, detail);
            let click = format!("aipa://session/{}", percent_encode_segment(&session.id));
            let actions = vec![NtfyAction {
                action: "view",
                label: "Open session",
                url: click.clone(),
            }];
            (title, message, click, actions)
        }
    };

    NtfyPayload {
        topic: topic.to_string(),
        title,
        message,
        priority,
        tags,
        click,
        actions,
    }
}

fn format_blind_message(session_label: &str) -> String {
    let trimmed = session_label.trim();
    if is_generic_session_label(trimmed) {
        format!("{trimmed}: Session requires confirmation")
    } else {
        "Session requires confirmation".to_string()
    }
}

fn is_generic_session_label(label: &str) -> bool {
    let Some(rest) = label.strip_prefix("Session") else {
        return false;
    };
    let rest = rest.trim();
    rest.is_empty() || rest.chars().all(|ch| ch.is_ascii_digit())
}

fn format_personal_message(session_label: &str, raw_detail: &str) -> String {
    let redacted_label = redact_sensitive_text(session_label);
    let label = redacted_label.trim();
    let concise_label = if label.is_empty() { "Session" } else { label };

    let redacted_detail = redact_sensitive_text(raw_detail);
    let plain_detail = strip_markdown_for_push(&redacted_detail);
    let normalized = normalize_whitespace(&plain_detail);

    if normalized.is_empty() {
        return concise_label.to_string();
    }

    let truncated = truncate_chars(&normalized, MAX_PERSONAL_DETAIL_CHARS);
    format!("{concise_label}: {truncated}")
}

fn normalize_whitespace(input: &str) -> String {
    input.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn strip_markdown_for_push(input: &str) -> String {
    let mut without_fences = String::with_capacity(input.len());
    let mut in_fence = false;
    for line in input.lines() {
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") {
            in_fence = !in_fence;
            if in_fence {
                without_fences.push_str(" (codigo) ");
            }
            continue;
        }
        if in_fence {
            continue;
        }
        let mut cleaned = trimmed;
        cleaned = cleaned.trim_start_matches('#').trim_start();
        if let Some(rest) = cleaned.strip_prefix("> ") {
            cleaned = rest;
        }
        if let Some(rest) = cleaned
            .strip_prefix("- ")
            .or_else(|| cleaned.strip_prefix("* "))
        {
            cleaned = rest;
        }
        without_fences.push_str(cleaned);
        without_fences.push(' ');
    }

    let mut out = String::with_capacity(without_fences.len());
    let mut chars = without_fences.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '`' | '*' => continue,
            '[' => {
                let mut label = String::new();
                let mut found_close = false;
                for inner in chars.by_ref() {
                    if inner == ']' {
                        found_close = true;
                        break;
                    }
                    label.push(inner);
                }
                if found_close && chars.peek() == Some(&'(') {
                    chars.next();
                    for url_ch in chars.by_ref() {
                        if url_ch == ')' {
                            break;
                        }
                    }
                    out.push_str(&label);
                } else {
                    out.push('[');
                    out.push_str(&label);
                    if found_close {
                        out.push(']');
                    }
                }
            }
            _ => out.push(ch),
        }
    }
    out
}

fn truncate_chars(input: &str, max_chars: usize) -> String {
    let mut chars = input.chars();
    let collected: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{collected}...")
    } else {
        collected
    }
}

fn percent_encode_segment(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else {
            let _ = write!(&mut out, "%{byte:02X}");
        }
    }
    out
}

fn redact_pem_blocks(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0;

    while let Some(rel_start) = input[cursor..].find("-----BEGIN ") {
        let start = cursor + rel_start;
        out.push_str(&input[cursor..start]);
        if let Some(rel_end_marker) = input[start..].find("-----END ") {
            let after_end_prefix = start + rel_end_marker + "-----END ".len();
            if let Some(rel_tail) = input[after_end_prefix..].find("-----") {
                let block_end = after_end_prefix + rel_tail + "-----".len();
                out.push_str("[REDACTED_PRIVATE_KEY]");
                cursor = block_end;
                continue;
            }
        }
        out.push_str(&input[start..start + "-----BEGIN ".len()]);
        cursor = start + "-----BEGIN ".len();
    }

    out.push_str(&input[cursor..]);
    out
}

fn redact_url_credentials(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0;

    while let Some(rel_scheme) = input[cursor..].find("://") {
        let after_scheme = cursor + rel_scheme + 3;
        out.push_str(&input[cursor..after_scheme]);

        let rest = &input[after_scheme..];
        let authority_end = rest
            .find(|ch: char| ch.is_whitespace() || matches!(ch, '/' | '?' | '#'))
            .unwrap_or(rest.len());
        let authority = &rest[..authority_end];

        if let Some(at_pos) = authority.rfind('@')
            && authority[..at_pos].contains(':')
        {
            out.push_str(REDACTED_PLACEHOLDER);
            out.push('@');
            out.push_str(&authority[at_pos + 1..]);
            cursor = after_scheme + authority_end;
            continue;
        }

        cursor = after_scheme;
    }

    out.push_str(&input[cursor..]);
    out
}

fn redact_token_spans(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0;
    let mut expect_secret_next = false;

    while cursor < input.len() {
        let rest = &input[cursor..];
        if let Some(first_ch) = rest.chars().next()
            && first_ch.is_whitespace()
        {
            let ws_len = rest
                .find(|ch: char| !ch.is_whitespace())
                .unwrap_or(rest.len());
            out.push_str(&rest[..ws_len]);
            cursor += ws_len;
            continue;
        }

        let tok_len = rest.find(char::is_whitespace).unwrap_or(rest.len());
        let token = &rest[..tok_len];

        if expect_secret_next {
            expect_secret_next = false;
            if token.eq_ignore_ascii_case("bearer") {
                out.push_str(token);
                expect_secret_next = true;
            } else {
                out.push_str(&replace_core_with_redacted(token));
            }
            cursor += tok_len;
            continue;
        }

        let (rewritten, next_is_secret) = redact_single_token(token);
        out.push_str(&rewritten);
        expect_secret_next = next_is_secret;
        cursor += tok_len;
    }

    out
}

fn redact_single_token(token: &str) -> (String, bool) {
    let (prefix, core, suffix) = split_wrapping_punctuation(token);
    if core.is_empty() {
        return (token.to_string(), false);
    }

    if core.eq_ignore_ascii_case("bearer") {
        return (token.to_string(), true);
    }

    if let Some(stripped_colon) = core.strip_suffix(':')
        && is_secret_key_name(stripped_colon)
    {
        return (token.to_string(), true);
    }
    if token.ends_with(':') {
        let core_without_colon = core.trim_end_matches(':');
        if is_secret_key_name(core_without_colon) {
            return (token.to_string(), true);
        }
    }

    if let Some((key, val)) = core.split_once('=')
        && is_secret_key_name(key.trim_matches(|ch| matches!(ch, '"' | '\'')))
        && !val.trim_matches(|ch| matches!(ch, '"' | '\'')).is_empty()
    {
        return (
            format!("{prefix}{key}={REDACTED_PLACEHOLDER}{suffix}"),
            false,
        );
    }

    if let Some((key, val)) = core.split_once(':')
        && is_secret_key_name(key.trim_matches(|ch| matches!(ch, '"' | '\'')))
        && !val.trim_matches(|ch| matches!(ch, '"' | '\'')).is_empty()
    {
        return (
            format!("{prefix}{key}:{REDACTED_PLACEHOLDER}{suffix}"),
            false,
        );
    }

    if looks_like_secret_token(core) {
        return (format!("{prefix}{REDACTED_PLACEHOLDER}{suffix}"), false);
    }

    (token.to_string(), false)
}

fn replace_core_with_redacted(token: &str) -> String {
    let (prefix, core, suffix) = split_wrapping_punctuation(token);
    if core.is_empty() {
        token.to_string()
    } else {
        format!("{prefix}{REDACTED_PLACEHOLDER}{suffix}")
    }
}

fn split_wrapping_punctuation(token: &str) -> (&str, &str, &str) {
    let start = token
        .find(|ch: char| !matches!(ch, '"' | '\'' | '(' | '[' | '{' | '<'))
        .unwrap_or(token.len());
    let rest = &token[start..];
    let end_offset = rest
        .rfind(|ch: char| !matches!(ch, '"' | '\'' | ')' | ']' | '}' | '>' | ',' | '.' | ';'))
        .map(|idx| idx + rest[idx..].chars().next().map_or(0, char::len_utf8))
        .unwrap_or(0);
    let core = &rest[..end_offset];
    let suffix = &rest[end_offset..];
    (&token[..start], core, suffix)
}

fn is_secret_key_name(key: &str) -> bool {
    let lower = key.trim().to_ascii_lowercase();
    SECRET_KEY_NAMES
        .iter()
        .any(|known| lower == *known || lower.ends_with(&format!("_{known}")))
}

fn looks_like_secret_token(candidate: &str) -> bool {
    let trimmed = candidate.trim_matches(|ch| matches!(ch, '"' | '\''));
    if trimmed.len() < 12 || !trimmed.is_ascii() {
        return false;
    }

    let valid_token_chars = trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'));
    if !valid_token_chars {
        return false;
    }

    if SECRET_TOKEN_PREFIXES
        .iter()
        .any(|prefix| trimmed.starts_with(prefix))
    {
        return true;
    }

    (trimmed.starts_with("AKIA") && trimmed.len() >= 16)
        || (trimmed.starts_with("AIza") && trimmed.len() >= 20)
}
