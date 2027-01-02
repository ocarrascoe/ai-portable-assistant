use std::collections::BTreeMap;
use std::env;
use std::fs;
use std::net::{IpAddr, SocketAddr};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Coding agents the broker can route sessions to.
pub const KNOWN_AGENTS: [&str; 5] = ["copilot", "antigravity", "claude", "codex", "custom"];

/// Normalize agent aliases (`github-copilot` -> `copilot`, `claude-code` -> `claude`, etc.).
#[must_use]
pub fn normalize_agent_id(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "copilot" | "github-copilot" => Some("copilot"),
        "antigravity" => Some("antigravity"),
        "claude" | "claude-code" | "claude_code" => Some("claude"),
        "codex" | "openai-codex" | "openai_codex" => Some("codex"),
        "custom" | "other" => Some("custom"),
        _ => None,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SecurityProfile {
    EnterpriseSafe,
    Personal,
}

impl SecurityProfile {
    #[must_use]
    pub fn is_enterprise_safe(self) -> bool {
        matches!(self, Self::EnterpriseSafe)
    }

    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::EnterpriseSafe => "enterprise_safe",
            Self::Personal => "personal",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct BrokerConfig {
    pub profile: SecurityProfile,
    /// Default agent for new sessions. Always enabled.
    pub agent_provider: String,
    /// Additional agents enabled alongside `agent_provider`. Users assign each agent its own
    /// workspace scope and pick one per chat.
    #[serde(default)]
    pub enabled_agents: Vec<String>,
    /// Per-agent workspace allowlists (each must sit inside `allowed_workspaces`).
    /// Required for each agent when multiple agents are enabled.
    #[serde(default)]
    pub agent_workspaces: BTreeMap<String, Vec<PathBuf>>,
    pub tracker_provider: String,
    pub allowed_workspaces: Vec<PathBuf>,
    pub bind_addr: String,
    pub token_hash: String,
    #[serde(default)]
    pub pairing_code_hash: Option<String>,
    #[serde(default)]
    pub pairing_code_expires_at: Option<String>,
    pub copilot_bridge_url: String,
    pub copilot_bridge_secret: String,
    /// Opt in to reading local VS Code Agent Host sessions.
    pub copilot_agent_host: bool,
    /// Separate opt-in to send messages to, and stop turns of, those sessions.
    pub copilot_agent_host_send: bool,
    pub antigravity_daemon_dir: Option<PathBuf>,
    pub antigravity_ls_addr: Option<String>,
    pub antigravity_csrf_token: Option<String>,
    #[serde(default)]
    pub claude_bin: Option<PathBuf>,
    #[serde(default)]
    pub codex_bin: Option<PathBuf>,
    #[serde(default)]
    pub custom_agent_bin: Option<PathBuf>,
    pub jira_base_url: String,
    pub jira_email: String,
    pub jira_api_token: String,
    pub jira_project_key: String,
    pub notion_api_token: String,
    pub notion_database_id: String,
    pub local_roadmap_path: PathBuf,
    pub whisper_bin: PathBuf,
    pub whisper_model: PathBuf,
    pub ffmpeg_bin: PathBuf,
    pub audio_ffmpeg_timeout_ms: u64,
    pub audio_whisper_timeout_ms: u64,
    /// Optional dedicated directory for broker-owned profile state.
    #[serde(default)]
    pub state_dir: Option<PathBuf>,
    /// Optional Postgres URL for custom stateful extensions (empty = file-based).
    #[serde(default)]
    pub database_url: Option<String>,
    pub audit_log_path: PathBuf,
    pub tls_cert_path: Option<PathBuf>,
    pub tls_key_path: Option<PathBuf>,
    #[serde(default)]
    pub ntfy_base_url: Option<String>,
    #[serde(default)]
    pub ntfy_topic: Option<String>,
    #[serde(default)]
    pub ntfy_token: Option<String>,
}

impl Default for BrokerConfig {
    fn default() -> Self {
        Self {
            profile: SecurityProfile::EnterpriseSafe,
            agent_provider: "copilot".to_string(),
            enabled_agents: Vec::new(),
            agent_workspaces: BTreeMap::new(),
            tracker_provider: "none".to_string(),
            allowed_workspaces: Vec::new(),
            bind_addr: "127.0.0.1:8765".to_string(),
            token_hash: String::new(),
            pairing_code_hash: None,
            pairing_code_expires_at: None,
            copilot_bridge_url: "http://127.0.0.1:8766".to_string(),
            copilot_bridge_secret: String::new(),
            copilot_agent_host: false,
            copilot_agent_host_send: false,
            antigravity_daemon_dir: None,
            antigravity_ls_addr: None,
            antigravity_csrf_token: None,
            claude_bin: None,
            codex_bin: None,
            custom_agent_bin: None,
            jira_base_url: String::new(),
            jira_email: String::new(),
            jira_api_token: String::new(),
            jira_project_key: String::new(),
            notion_api_token: String::new(),
            notion_database_id: String::new(),
            local_roadmap_path: PathBuf::from("ROADMAP.md"),
            whisper_bin: PathBuf::from("whisper-cli"),
            whisper_model: PathBuf::from("models/ggml-base.bin"),
            ffmpeg_bin: PathBuf::from("ffmpeg"),
            audio_ffmpeg_timeout_ms: 30_000,
            audio_whisper_timeout_ms: 300_000,
            state_dir: None,
            database_url: None,
            audit_log_path: PathBuf::from("audit.jsonl"),
            tls_cert_path: None,
            tls_key_path: None,
            ntfy_base_url: None,
            ntfy_topic: None,
            ntfy_token: None,
        }
    }
}

#[derive(Debug, Error)]
pub enum ConfigError {
    #[error("failed to read config file: {0}")]
    Io(#[from] std::io::Error),
    #[error("failed to parse TOML config: {0}")]
    Parse(#[from] toml::de::Error),
    #[error("invalid security profile '{0}'")]
    InvalidProfile(String),
    #[error("unknown coding agent '{0}'")]
    InvalidAgent(String),
    #[error("invalid agent workspace configuration: {0}")]
    InvalidAgentWorkspace(String),
    #[error("transport security error: {0}")]
    InvalidTransportSecurity(String),
}

impl BrokerConfig {
    #[must_use]
    pub fn broker_state_dir(&self) -> &Path {
        self.state_dir.as_deref().unwrap_or_else(|| {
            self.audit_log_path
                .parent()
                .filter(|path| !path.as_os_str().is_empty())
                .unwrap_or_else(|| Path::new("."))
        })
    }

    #[must_use]
    pub fn models_file_path(&self) -> PathBuf {
        self.state_dir
            .as_ref()
            .map_or_else(crate::session_extras::default_models_file_path, |dir| {
                dir.join("conversation_models.json")
            })
    }

    #[must_use]
    pub fn annotations_file_path(&self) -> PathBuf {
        self.state_dir.as_ref().map_or_else(
            crate::session_extras::default_annotations_file_path,
            |dir| dir.join("session_annotations.json"),
        )
    }

    #[must_use]
    pub fn attachments_dir(&self) -> PathBuf {
        self.state_dir
            .as_ref()
            .map_or_else(crate::session_extras::default_attachments_dir, |dir| {
                dir.join("attachments")
            })
    }

    #[must_use]
    pub fn task_specs_dir(&self) -> PathBuf {
        self.broker_state_dir().join("task_specs")
    }

    /// Load configuration from a TOML file.
    pub fn from_toml_file(path: &Path) -> Result<Self, ConfigError> {
        let raw = fs::read_to_string(path)?;
        let config: Self = toml::from_str(&raw)?;
        Ok(config)
    }

    /// Load configuration from `AIPA_CONFIG` or `aipa.toml` if present, then apply env overrides.
    pub fn load_default() -> Result<Self, ConfigError> {
        let config_path = env::var("AIPA_CONFIG")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from("aipa.toml"));

        let mut config = if config_path.exists() {
            Self::from_toml_file(&config_path)?
        } else {
            Self::default()
        };

        config.apply_env_overrides()?;
        Ok(config)
    }

    /// Apply environment variable overrides without mutating defaults when unset.
    pub fn apply_env_overrides(&mut self) -> Result<(), ConfigError> {
        self.apply_env_with(|key| env::var(key).ok())
    }

    /// Apply overrides from an arbitrary key-value lookup closure.
    pub fn apply_env_with<F>(&mut self, get_var: F) -> Result<(), ConfigError>
    where
        F: Fn(&str) -> Option<String>,
    {
        if let Some(profile) = get_var("AIPA_SECURITY_PROFILE") {
            let trimmed = profile.trim();
            self.profile = match trimmed {
                "enterprise_safe" => SecurityProfile::EnterpriseSafe,
                "personal" => SecurityProfile::Personal,
                _ => return Err(ConfigError::InvalidProfile(trimmed.to_string())),
            };
        }

        apply_string_lookup(&get_var, "AIPA_AGENT_PROVIDER", &mut self.agent_provider);
        if let Some(raw) = get_var("AIPA_ENABLED_AGENTS") {
            self.enabled_agents = raw
                .split(',')
                .map(str::trim)
                .filter(|item| !item.is_empty())
                .map(ToString::to_string)
                .collect();
        }
        for agent in KNOWN_AGENTS {
            let var = format!("AIPA_AGENT_WORKSPACES_{}", agent.to_ascii_uppercase());
            if let Some(raw) = get_var(&var) {
                let paths: Vec<PathBuf> = env::split_paths(&raw)
                    .filter(|item| !item.as_os_str().is_empty())
                    .collect();
                if paths.is_empty() {
                    self.agent_workspaces.remove(agent);
                } else {
                    self.agent_workspaces.insert(agent.to_string(), paths);
                }
            }
        }
        apply_string_lookup(
            &get_var,
            "AIPA_TRACKER_PROVIDER",
            &mut self.tracker_provider,
        );
        apply_string_lookup(&get_var, "AIPA_BIND_ADDR", &mut self.bind_addr);
        apply_string_lookup(&get_var, "AIPA_TOKEN_HASH", &mut self.token_hash);
        apply_opt_string_lookup(
            &get_var,
            "AIPA_PAIRING_CODE_HASH",
            &mut self.pairing_code_hash,
        );
        apply_opt_string_lookup(
            &get_var,
            "AIPA_PAIRING_CODE_EXPIRES_AT",
            &mut self.pairing_code_expires_at,
        );
        apply_string_lookup(
            &get_var,
            "AIPA_COPILOT_BRIDGE_URL",
            &mut self.copilot_bridge_url,
        );
        apply_string_lookup(
            &get_var,
            "AIPA_COPILOT_BRIDGE_SECRET",
            &mut self.copilot_bridge_secret,
        );
        apply_string_lookup(&get_var, "AIPA_JIRA_BASE_URL", &mut self.jira_base_url);
        apply_string_lookup(&get_var, "AIPA_JIRA_EMAIL", &mut self.jira_email);
        apply_string_lookup(&get_var, "AIPA_JIRA_API_TOKEN", &mut self.jira_api_token);
        apply_string_lookup(
            &get_var,
            "AIPA_JIRA_PROJECT_KEY",
            &mut self.jira_project_key,
        );
        apply_string_lookup(
            &get_var,
            "AIPA_NOTION_API_TOKEN",
            &mut self.notion_api_token,
        );
        apply_string_lookup(
            &get_var,
            "AIPA_NOTION_DATABASE_ID",
            &mut self.notion_database_id,
        );

        if let Some(workspaces) = get_var("AIPA_ALLOWED_WORKSPACES") {
            self.allowed_workspaces = env::split_paths(&workspaces)
                .filter(|item| !item.as_os_str().is_empty())
                .collect();
        }

        apply_path_lookup(
            &get_var,
            "AIPA_LOCAL_ROADMAP_PATH",
            &mut self.local_roadmap_path,
        );
        apply_path_lookup(&get_var, "AIPA_WHISPER_BIN", &mut self.whisper_bin);
        apply_path_lookup(&get_var, "AIPA_WHISPER_MODEL", &mut self.whisper_model);
        apply_path_lookup(&get_var, "AIPA_FFMPEG_BIN", &mut self.ffmpeg_bin);
        apply_opt_path_lookup(&get_var, "AIPA_STATE_DIR", &mut self.state_dir);
        apply_opt_string_lookup(&get_var, "AIPA_DATABASE_URL", &mut self.database_url);
        apply_path_lookup(&get_var, "AIPA_AUDIT_LOG_PATH", &mut self.audit_log_path);
        apply_opt_path_lookup(&get_var, "AIPA_TLS_CERT_PATH", &mut self.tls_cert_path);
        apply_opt_path_lookup(&get_var, "AIPA_TLS_KEY_PATH", &mut self.tls_key_path);
        apply_opt_path_lookup(
            &get_var,
            "AIPA_ANTIGRAVITY_DAEMON_DIR",
            &mut self.antigravity_daemon_dir,
        );
        apply_opt_string_lookup(
            &get_var,
            "AIPA_ANTIGRAVITY_LS_ADDR",
            &mut self.antigravity_ls_addr,
        );
        apply_opt_string_lookup(
            &get_var,
            "AIPA_ANTIGRAVITY_CSRF_TOKEN",
            &mut self.antigravity_csrf_token,
        );
        apply_opt_path_lookup(&get_var, "AIPA_CLAUDE_BIN", &mut self.claude_bin);
        apply_opt_path_lookup(&get_var, "AIPA_CODEX_BIN", &mut self.codex_bin);
        apply_opt_path_lookup(
            &get_var,
            "AIPA_CUSTOM_AGENT_BIN",
            &mut self.custom_agent_bin,
        );
        apply_opt_string_lookup(&get_var, "AIPA_NTFY_BASE_URL", &mut self.ntfy_base_url);
        apply_opt_string_lookup(&get_var, "AIPA_NTFY_TOPIC", &mut self.ntfy_topic);
        apply_opt_string_lookup(&get_var, "AIPA_NTFY_TOKEN", &mut self.ntfy_token);

        Ok(())
    }

    /// Enforce fail-closed transport security rules before binding the HTTP/HTTPS listener.
    ///
    /// Under `enterprise_safe`, binding to a non-loopback address fails closed unless both
    /// `tls_cert_path` and `tls_key_path` are configured and exist on disk.
    pub fn validate_transport_security(&self) -> Result<(), ConfigError> {
        match (&self.tls_cert_path, &self.tls_key_path) {
            (Some(cert), Some(key)) => {
                if !cert.is_file() {
                    return Err(ConfigError::InvalidTransportSecurity(format!(
                        "TLS certificate file not found: {}",
                        cert.display()
                    )));
                }
                if !key.is_file() {
                    return Err(ConfigError::InvalidTransportSecurity(format!(
                        "TLS private key file not found: {}",
                        key.display()
                    )));
                }
            }
            (Some(_), None) | (None, Some(_)) => {
                return Err(ConfigError::InvalidTransportSecurity(
                    "both tls_cert_path and tls_key_path must be configured together".to_string(),
                ));
            }
            (None, None) => {
                if self.profile.is_enterprise_safe() && !is_loopback_bind(&self.bind_addr) {
                    return Err(ConfigError::InvalidTransportSecurity(format!(
                        "enterprise_safe profile refuses non-loopback bind '{}' without TLS (configure AIPA_TLS_CERT_PATH and AIPA_TLS_KEY_PATH)",
                        self.bind_addr
                    )));
                }
            }
        }
        Ok(())
    }

    /// Enabled agents with the default (`agent_provider`) first, normalized and deduplicated.
    /// Unknown names are skipped here; [`Self::validate_agents`] reports them at startup.
    #[must_use]
    pub fn enabled_agent_ids(&self) -> Vec<&'static str> {
        let mut ids: Vec<&'static str> = Vec::new();
        let default_agent = normalize_agent_id(&self.agent_provider).unwrap_or("copilot");
        ids.push(default_agent);
        for raw in &self.enabled_agents {
            if let Some(id) = normalize_agent_id(raw)
                && !ids.contains(&id)
            {
                ids.push(id);
            }
        }
        ids
    }

    #[must_use]
    pub fn default_agent_id(&self) -> &'static str {
        self.enabled_agent_ids()[0]
    }

    /// `None` for the default agent so single-agent providers keep their own routing.
    #[must_use]
    pub fn explicit_agent<'a>(&self, agent: &'a str) -> Option<&'a str> {
        (agent != self.default_agent_id()).then_some(agent)
    }

    #[must_use]
    pub fn is_agent_enabled(&self, agent: &str) -> bool {
        normalize_agent_id(agent).is_some_and(|id| self.enabled_agent_ids().contains(&id))
    }

    /// Extra workspace allowlist for an agent, when configured (applied on top of
    /// `allowed_workspaces`).
    #[must_use]
    pub fn agent_workspace_allowlist(&self, agent: &str) -> Option<&[PathBuf]> {
        normalize_agent_id(agent)
            .and_then(|id| {
                self.agent_workspaces
                    .iter()
                    .find(|(name, _)| normalize_agent_id(name) == Some(id))
                    .map(|(_, roots)| roots)
            })
            .filter(|roots| !roots.is_empty())
            .map(Vec::as_slice)
    }

    /// Fail closed on unknown agent names so a typo never silently disables a restriction, and
    /// on per-agent roots outside `allowed_workspaces` (an agent may only be narrowed).
    pub fn validate_agents(&self) -> Result<(), ConfigError> {
        if let Some(state_dir) = &self.state_dir {
            let state_path = fs::canonicalize(state_dir).map_err(|err| {
                ConfigError::InvalidAgentWorkspace(format!(
                    "profile state directory is unavailable: {err}"
                ))
            })?;
            if !state_dir.is_absolute() || !state_path.is_dir() {
                return Err(ConfigError::InvalidAgentWorkspace(
                    "profile state directory must be an existing absolute directory".to_string(),
                ));
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let metadata = fs::metadata(&state_path).map_err(|err| {
                    ConfigError::InvalidAgentWorkspace(format!(
                        "cannot inspect profile state directory: {err}"
                    ))
                })?;
                if metadata.permissions().mode() & 0o077 != 0 {
                    return Err(ConfigError::InvalidAgentWorkspace(
                        "profile state directory must not be accessible to group or others"
                            .to_string(),
                    ));
                }
            }
            let audit_parent = self.audit_log_path.parent().ok_or_else(|| {
                ConfigError::InvalidAgentWorkspace("audit log needs a parent directory".to_string())
            })?;
            if fs::canonicalize(audit_parent).ok().as_deref() != Some(state_path.as_path()) {
                return Err(ConfigError::InvalidAgentWorkspace(
                    "audit log must be stored in the profile state directory".to_string(),
                ));
            }
        }
        if self.allowed_workspaces.is_empty() {
            return Err(ConfigError::InvalidAgentWorkspace(
                "at least one allowed workspace directory is required".to_string(),
            ));
        }
        let mut names: Vec<&str> = vec![self.agent_provider.as_str()];
        names.extend(self.enabled_agents.iter().map(String::as_str));
        names.extend(self.agent_workspaces.keys().map(String::as_str));
        for name in names {
            if normalize_agent_id(name).is_none() {
                return Err(ConfigError::InvalidAgent(name.trim().to_string()));
            }
        }
        let mut canonical_roots: Vec<(&str, PathBuf)> = Vec::new();
        let mut configured_agents = Vec::new();
        for (agent, roots) in &self.agent_workspaces {
            let id = normalize_agent_id(agent).expect("agent names were validated above");
            if configured_agents.contains(&id) {
                return Err(ConfigError::InvalidAgentWorkspace(format!(
                    "multiple workspace lists configured for agent '{id}'"
                )));
            }
            configured_agents.push(id);
            for root in roots {
                let canonical = fs::canonicalize(root).map_err(|err| {
                    ConfigError::InvalidAgentWorkspace(format!(
                        "{agent}: cannot resolve workspace '{}': {err}",
                        root.display()
                    ))
                })?;
                if !canonical.is_dir()
                    || crate::security::resolve_safe_workspace(&self.allowed_workspaces, &canonical)
                        .is_err()
                {
                    return Err(ConfigError::InvalidAgentWorkspace(format!(
                        "{agent}: workspace '{}' is not a directory inside allowed_workspaces",
                        root.display()
                    )));
                }
                if self.is_agent_enabled(id) {
                    canonical_roots.push((id, canonical));
                }
            }
        }
        let enabled = self.enabled_agent_ids();
        for agent in &enabled {
            if matches!(*agent, "claude" | "codex" | "custom") && self.profile.is_enterprise_safe()
            {
                return Err(ConfigError::InvalidAgentWorkspace(format!(
                    "{agent}: enterprise_safe requires an adapter with enforced OS confinement and approval-gated actions; this CLI adapter does not provide both"
                )));
            }
        }
        if self
            .agent_workspaces
            .keys()
            .any(|name| normalize_agent_id(name).is_some_and(|id| !enabled.contains(&id)))
        {
            return Err(ConfigError::InvalidAgentWorkspace(
                "workspace scopes may only be configured for enabled agents".to_string(),
            ));
        }
        if enabled.len() > 1 {
            for agent in enabled {
                if self.agent_workspace_allowlist(agent).is_none() {
                    return Err(ConfigError::InvalidAgentWorkspace(format!(
                        "{agent}: multiple agents require an explicit non-empty workspace list for every agent"
                    )));
                }
            }
            for (index, (agent, root)) in canonical_roots.iter().enumerate() {
                for (other_agent, other_root) in &canonical_roots[index + 1..] {
                    if agent != other_agent
                        && (root.starts_with(other_root) || other_root.starts_with(root))
                    {
                        return Err(ConfigError::InvalidAgentWorkspace(format!(
                            "workspace roots for '{agent}' and '{other_agent}' overlap"
                        )));
                    }
                }
            }
        }
        Ok(())
    }

    /// Config handed to one agent's provider: its workspace allowlist is narrowed to the
    /// agent's own roots, so listing, continuing and approving existing chats obey it too.
    #[must_use]
    pub fn scoped_to_agent(&self, agent: &str) -> Self {
        let mut scoped = self.clone();
        if let Some(roots) = self.agent_workspace_allowlist(agent) {
            scoped.allowed_workspaces = roots.to_vec();
        }
        scoped
    }

    /// Return whether task tracking is enabled when a supported provider is selected.
    ///
    /// Supported providers (`"jira"`, `"local_markdown"`, `"notion"`) are opt-in and
    /// remain usable under both `personal` and `enterprise_safe` profiles when configured;
    /// `"none"` and empty values remain disabled.
    #[must_use]
    pub fn trackers_enabled(&self) -> bool {
        let provider = self.tracker_provider.trim().to_ascii_lowercase();
        !provider.is_empty() && provider != "none"
    }
}

/// Return true if `bind_addr` targets loopback (`127.0.0.0/8`, `::1`, or `localhost`).
#[must_use]
pub fn is_loopback_bind(bind_addr: &str) -> bool {
    let trimmed = bind_addr.trim();
    if trimmed.is_empty() {
        return false;
    }
    if let Ok(addr) = trimmed.parse::<SocketAddr>() {
        return addr.ip().is_loopback();
    }
    if let Ok(ip) = trimmed.parse::<IpAddr>() {
        return ip.is_loopback();
    }
    if let Some((host, _port)) = trimmed.rsplit_once(':') {
        let clean_host = host.trim().trim_start_matches('[').trim_end_matches(']');
        if clean_host.eq_ignore_ascii_case("localhost") {
            return true;
        }
        if let Ok(ip) = clean_host.parse::<IpAddr>() {
            return ip.is_loopback();
        }
    }
    false
}

fn apply_string_lookup<F>(get_var: &F, var: &str, target: &mut String)
where
    F: Fn(&str) -> Option<String>,
{
    if let Some(value) = get_var(var)
        && !value.trim().is_empty()
    {
        *target = value.trim().to_string();
    }
}

fn apply_path_lookup<F>(get_var: &F, var: &str, target: &mut PathBuf)
where
    F: Fn(&str) -> Option<String>,
{
    if let Some(value) = get_var(var)
        && !value.trim().is_empty()
    {
        *target = PathBuf::from(value.trim());
    }
}

fn apply_opt_path_lookup<F>(get_var: &F, var: &str, target: &mut Option<PathBuf>)
where
    F: Fn(&str) -> Option<String>,
{
    if let Some(value) = get_var(var)
        && !value.trim().is_empty()
    {
        *target = Some(PathBuf::from(value.trim()));
    }
}

fn apply_opt_string_lookup<F>(get_var: &F, var: &str, target: &mut Option<String>)
where
    F: Fn(&str) -> Option<String>,
{
    if let Some(value) = get_var(var)
        && !value.trim().is_empty()
    {
        *target = Some(value.trim().to_string());
    }
}
