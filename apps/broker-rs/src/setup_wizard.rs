use std::collections::BTreeMap;
use std::env;
use std::fmt::Write as _;
use std::fs;
use std::io::{self, BufRead, Write as _};
use std::net::{IpAddr, SocketAddr, UdpSocket};
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};
use tempfile::{Builder as TempDirBuilder, NamedTempFile};
use thiserror::Error;
use uuid::Uuid;

use crate::config::{BrokerConfig, SecurityProfile, normalize_agent_id};
use crate::security::hash_token;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ToolAvailability {
    pub name: String,
    pub available: bool,
    pub path: Option<PathBuf>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EnvironmentReport {
    pub code: ToolAvailability,
    pub gh: ToolAvailability,
    pub whisper_cli: ToolAvailability,
    pub ffmpeg: ToolAvailability,
    pub tailscale: ToolAvailability,
    pub openssl: ToolAvailability,
    #[serde(default)]
    pub whisper_model: Option<PathBuf>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetupAnswers {
    pub profile: SecurityProfile,
    /// One agent or a comma-separated list; the first is the default.
    pub agent_provider: String,
    pub tracker_provider: String,
    pub workspaces: Vec<PathBuf>,
    pub bind_addr: String,
    pub network_mode: String,
    #[serde(default)]
    pub public_host: Option<String>,
    #[serde(default)]
    pub ntfy_topic: Option<String>,
    #[serde(default)]
    pub whisper_model_path: Option<PathBuf>,
    /// Per-agent workspace allowlists. Multi-agent setups require a disjoint scope per agent.
    #[serde(default)]
    pub agent_workspaces: BTreeMap<String, Vec<PathBuf>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetupOutcome {
    pub config_path: PathBuf,
    pub env_path: PathBuf,
    pub tls_cert_path: Option<PathBuf>,
    pub tls_key_path: Option<PathBuf>,
    pub profile: SecurityProfile,
    pub agent_provider: String,
    pub tracker_provider: String,
    pub token_hash: String,
    pub raw_token: String,
    pub bridge_secret: String,
    pub pairing_uri: String,
    pub broker_url: String,
}

#[derive(Debug, Error)]
pub enum SetupError {
    #[error("invalid workspace configuration: {0}")]
    InvalidWorkspace(String),
    #[error("unsupported agent provider '{0}'")]
    InvalidAgentProvider(String),
    #[error("invalid agent workspace: {0}")]
    InvalidAgentWorkspace(String),
    #[error("unsupported tracker provider '{0}' (expected none, jira, local_markdown, or notion)")]
    InvalidTrackerProvider(String),
    #[error("tracker provider '{0}' is not permitted under enterprise_safe profile")]
    DisallowedTrackerForProfile(String),
    #[error("unsupported network mode '{0}' (expected loopback, tailscale, or lan_tls)")]
    InvalidNetworkMode(String),
    #[error(
        "tailscale mode produced an insecure broker URL '{0}'; pass --public-host <machine>.<tailnet>.ts.net with a loopback --bind-addr and run `tailscale serve --bg http://127.0.0.1:<port>`, or use --network-mode lan_tls"
    )]
    InsecureRemoteUrl(String),
    #[error("invalid bind address '{0}' (expected host:port)")]
    InvalidBindAddr(String),
    #[error("invalid ntfy topic '{0}'")]
    InvalidNtfyTopic(String),
    #[error("invalid whisper model path '{0}'")]
    InvalidWhisperModelPath(String),
    #[error("openssl is required in PATH to generate LAN TLS certificates")]
    MissingOpenSsl,
    #[error("openssl certificate generation failed: {0}")]
    TlsGeneration(String),
    #[error("invalid CLI arguments: {0}")]
    InvalidArgs(String),
    #[error("failed to serialize TOML config: {0}")]
    TomlSerialize(#[from] toml::ser::Error),
    #[error("I/O error during setup: {0}")]
    Io(#[from] io::Error),
}

/// Detect optional and required external binaries in `PATH` without spawning network calls.
#[must_use]
pub fn detect_environment() -> EnvironmentReport {
    EnvironmentReport {
        code: check_tool("code"),
        gh: check_tool("gh"),
        whisper_cli: check_tool("whisper-cli"),
        ffmpeg: check_tool("ffmpeg"),
        tailscale: check_tool("tailscale"),
        openssl: check_tool("openssl"),
        whisper_model: detect_default_whisper_model(),
    }
}

fn detect_default_whisper_model() -> Option<PathBuf> {
    let home = env::var_os("HOME").or_else(|| env::var_os("USERPROFILE"))?;
    detect_whisper_model_in_home(Path::new(&home))
}

/// Return `$HOME/.aipa/models/ggml-small.bin` when present as a regular file.
#[must_use]
pub fn detect_whisper_model_in_home(home: &Path) -> Option<PathBuf> {
    let candidate = home.join(".aipa").join("models").join("ggml-small.bin");
    if candidate.is_file() {
        Some(candidate)
    } else {
        None
    }
}

fn check_tool(name: &str) -> ToolAvailability {
    let path = find_executable_in_path(name);
    ToolAvailability {
        name: name.to_string(),
        available: path.is_some(),
        path,
    }
}

fn find_executable_in_path(name: &str) -> Option<PathBuf> {
    let path_var = env::var_os("PATH")?;
    for dir in env::split_paths(&path_var) {
        let candidate = dir.join(name);
        if is_executable_file(&candidate) {
            return Some(candidate);
        }
    }
    None
}

fn is_executable_file(path: &Path) -> bool {
    let Ok(meta) = fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

/// Deterministically validate inputs and write `aipa.toml`, `0600` `.env`, optional TLS cert/key,
/// and return the pairing URI and hashes without echoing raw secrets.
pub fn write_setup_bundle(
    output_dir: &Path,
    answers: &SetupAnswers,
) -> Result<SetupOutcome, SetupError> {
    write_setup_bundle_with_bridge_port(output_dir, answers, None)
}

fn write_setup_bundle_with_bridge_port(
    output_dir: &Path,
    answers: &SetupAnswers,
    bridge_port: Option<u16>,
) -> Result<SetupOutcome, SetupError> {
    let agents = normalize_agent_list(&answers.agent_provider)?;
    let agent_provider = agents[0].to_string();
    let tracker_provider = normalize_tracker_provider(answers.profile, &answers.tracker_provider)?;
    let network_mode = normalize_network_mode(&answers.network_mode)?;
    let bind_addr = validate_bind_addr(&answers.bind_addr)?;
    let default_cfg = BrokerConfig::default();
    let copilot_bridge_url = bridge_port.map_or_else(
        || default_cfg.copilot_bridge_url.clone(),
        |port| format!("http://127.0.0.1:{port}"),
    );
    let broker_port = bind_addr
        .rsplit_once(':')
        .and_then(|(_, value)| value.parse::<u16>().ok());
    let effective_bridge_port = copilot_bridge_url
        .rsplit_once(':')
        .and_then(|(_, value)| value.parse::<u16>().ok());
    if agents.contains(&"copilot") && broker_port == effective_bridge_port {
        return Err(SetupError::InvalidArgs(
            "broker and Copilot bridge must use different ports".to_string(),
        ));
    }
    let public_host = validate_public_host(answers.public_host.as_deref())?;
    let ntfy_topic = validate_ntfy_topic(answers.ntfy_topic.as_deref())?;
    let whisper_model_path = validate_whisper_model_path(answers.whisper_model_path.as_deref())?;
    let workspaces = validate_workspaces(&answers.workspaces)?;
    let agent_workspaces =
        validate_agent_workspaces(&answers.agent_workspaces, &agents, &workspaces)?;

    BrokerConfig {
        profile: answers.profile,
        agent_provider: agent_provider.clone(),
        enabled_agents: agents.iter().map(ToString::to_string).collect(),
        agent_workspaces: agent_workspaces.clone(),
        allowed_workspaces: workspaces.clone(),
        ..BrokerConfig::default()
    }
    .validate_agents()
    .map_err(|err| SetupError::InvalidAgentWorkspace(err.to_string()))?;

    let existing_config = output_dir.join("aipa.toml");
    match fs::symlink_metadata(&existing_config) {
        Ok(_) => {
            return Err(SetupError::InvalidArgs(format!(
                "{} already exists; choose a new output directory to avoid reusing profile state",
                existing_config.display()
            )));
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => {}
        Err(err) => return Err(err.into()),
    }
    let existing_env = output_dir.join(".env");
    match fs::symlink_metadata(&existing_env) {
        Ok(_) => {
            return Err(SetupError::InvalidArgs(format!(
                "{} already exists; choose a new output directory to avoid overwriting credentials",
                existing_env.display()
            )));
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => {}
        Err(err) => return Err(err.into()),
    }

    fs::create_dir_all(output_dir)?;

    let raw_token = generate_token("aipa");
    let token_hash = hash_token(&raw_token);
    let pairing_code = generate_token("aipa_pair");
    let pairing_code_hash = hash_token(&pairing_code);
    let pairing_code_expires_at = (chrono::Utc::now() + chrono::Duration::minutes(10)).to_rfc3339();
    let bridge_secret = generate_token("aipa_bridge");

    let advertised_host =
        resolve_advertised_host(&bind_addr, &network_mode, public_host.as_deref());

    // Mobile and Watch clients reject remote plain HTTP, so fail before any secrets are written.
    let broker_url = build_broker_url(&bind_addr, &network_mode, &advertised_host);
    if network_mode == "tailscale" && !broker_url.starts_with("https://") {
        return Err(SetupError::InsecureRemoteUrl(broker_url));
    }

    let state_dir = output_dir.join(".aipa-state");
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    match builder.create(&state_dir) {
        Ok(()) => {}
        Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {}
        Err(err) => return Err(err.into()),
    }
    let metadata = fs::symlink_metadata(&state_dir)?;
    if !metadata.is_dir() {
        return Err(
            io::Error::other("profile state path must be a directory, not a symlink").into(),
        );
    }
    #[cfg(unix)]
    if metadata.permissions().mode() & 0o077 != 0 {
        return Err(io::Error::other(
            "profile state directory must not be accessible to group or others",
        )
        .into());
    }
    if fs::read_dir(&state_dir)?.next().transpose()?.is_some() {
        return Err(SetupError::InvalidArgs(format!(
            "{} is not empty; choose a new output directory to avoid reusing profile state",
            state_dir.display()
        )));
    }
    let state_dir = fs::canonicalize(state_dir)?;

    let (tls_cert_path, tls_key_path) = if network_mode == "lan_tls" {
        let san_hosts = vec![advertised_host.clone()];
        let (cert, key) = generate_lan_tls_pair(output_dir, &san_hosts)?;
        (Some(cert), Some(key))
    } else {
        (None, None)
    };

    let config = BrokerConfig {
        profile: answers.profile,
        agent_provider: agent_provider.clone(),
        enabled_agents: agents.iter().map(ToString::to_string).collect(),
        agent_workspaces,
        tracker_provider: tracker_provider.clone(),
        allowed_workspaces: workspaces.clone(),
        bind_addr: bind_addr.clone(),
        state_dir: Some(state_dir.clone()),
        audit_log_path: state_dir.join("audit.jsonl"),
        token_hash: token_hash.clone(),
        pairing_code_hash: Some(pairing_code_hash.clone()),
        pairing_code_expires_at: Some(pairing_code_expires_at.clone()),
        copilot_bridge_url,
        copilot_bridge_secret: String::new(),
        jira_api_token: String::new(),
        notion_api_token: String::new(),
        whisper_model: whisper_model_path
            .clone()
            .unwrap_or_else(|| default_cfg.whisper_model.clone()),
        tls_cert_path: tls_cert_path.clone(),
        tls_key_path: tls_key_path.clone(),
        ..default_cfg
    };

    let config_path = output_dir.join("aipa.toml");
    let toml_content = toml::to_string_pretty(&config)?;
    write_secret_file(&config_path, &toml_content)?;

    let env_path = output_dir.join(".env");
    let env_content = build_env_content(
        &config,
        &bridge_secret,
        tls_cert_path.as_deref(),
        tls_key_path.as_deref(),
        ntfy_topic.as_deref(),
        whisper_model_path.as_deref(),
    );
    write_secret_file(&env_path, &env_content)?;

    let pairing_uri = build_pairing_uri(
        &broker_url,
        &raw_token,
        &pairing_code,
        answers.profile,
        &agent_provider,
        &tracker_provider,
    );

    Ok(SetupOutcome {
        config_path,
        env_path,
        tls_cert_path,
        tls_key_path,
        profile: answers.profile,
        agent_provider: agents.join(","),
        tracker_provider,
        token_hash,
        raw_token,
        bridge_secret,
        pairing_uri,
        broker_url,
    })
}

/// Parse `copilot`, `antigravity` or a comma-separated list; the first entry is the default agent.
fn normalize_agent_list(raw: &str) -> Result<Vec<&'static str>, SetupError> {
    let mut agents: Vec<&'static str> = Vec::new();
    for item in raw
        .split(',')
        .map(str::trim)
        .filter(|item| !item.is_empty())
    {
        let id = normalize_agent_id(item)
            .ok_or_else(|| SetupError::InvalidAgentProvider(item.to_string()))?;
        if !agents.contains(&id) {
            agents.push(id);
        }
    }
    if agents.is_empty() {
        return Err(SetupError::InvalidAgentProvider(raw.trim().to_string()));
    }
    Ok(agents)
}

fn validate_agent_workspaces(
    raw: &BTreeMap<String, Vec<PathBuf>>,
    agents: &[&'static str],
    allowed_workspaces: &[PathBuf],
) -> Result<BTreeMap<String, Vec<PathBuf>>, SetupError> {
    let mut out = BTreeMap::new();
    for (name, paths) in raw {
        let agent = normalize_agent_id(name)
            .ok_or_else(|| SetupError::InvalidAgentProvider(name.trim().to_string()))?;
        if !agents.contains(&agent) {
            return Err(SetupError::InvalidAgentWorkspace(format!(
                "agent '{agent}' is not enabled (add it to --agent)"
            )));
        }
        let canonical = validate_workspaces(paths)?;
        for path in &canonical {
            if crate::security::resolve_safe_workspace(allowed_workspaces, path).is_err() {
                return Err(SetupError::InvalidAgentWorkspace(format!(
                    "'{}' for agent '{agent}' is outside the allowed workspaces",
                    path.display()
                )));
            }
        }
        out.entry(agent.to_string())
            .or_insert_with(Vec::new)
            .extend(canonical);
    }
    Ok(out)
}

fn normalize_tracker_provider(profile: SecurityProfile, raw: &str) -> Result<String, SetupError> {
    let normalized = raw.trim().to_ascii_lowercase();
    match normalized.as_str() {
        "none" | "jira" | "local_markdown" => Ok(normalized),
        "notion" => {
            if profile.is_enterprise_safe() {
                Err(SetupError::DisallowedTrackerForProfile(normalized))
            } else {
                Ok(normalized)
            }
        }
        _ => Err(SetupError::InvalidTrackerProvider(raw.trim().to_string())),
    }
}

fn normalize_network_mode(raw: &str) -> Result<String, SetupError> {
    let normalized = raw.trim().to_ascii_lowercase();
    match normalized.as_str() {
        "loopback" | "tailscale" | "lan_tls" => Ok(normalized),
        _ => Err(SetupError::InvalidNetworkMode(raw.trim().to_string())),
    }
}

fn validate_bind_addr(raw: &str) -> Result<String, SetupError> {
    if raw.chars().any(char::is_control) {
        return Err(SetupError::InvalidBindAddr(raw.to_string()));
    }
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(SetupError::InvalidBindAddr(trimmed.to_string()));
    }
    if trimmed.parse::<SocketAddr>().is_ok() {
        return Ok(trimmed.to_string());
    }
    if let Some((host, port_str)) = trimmed.rsplit_once(':')
        && !host.is_empty()
        && !host.chars().any(|c| {
            c.is_whitespace() || c.is_control() || matches!(c, '/' | '?' | '#' | '@' | ':')
        })
        && port_str.parse::<u16>().is_ok()
    {
        return Ok(trimmed.to_string());
    }
    Err(SetupError::InvalidBindAddr(trimmed.to_string()))
}

fn validate_workspaces(workspaces: &[PathBuf]) -> Result<Vec<PathBuf>, SetupError> {
    if workspaces.is_empty() {
        return Err(SetupError::InvalidWorkspace(
            "at least one workspace directory must be provided".to_string(),
        ));
    }

    let mut canonical = Vec::with_capacity(workspaces.len());
    for ws in workspaces {
        if ws.as_os_str().is_empty() {
            return Err(SetupError::InvalidWorkspace(
                "workspace path cannot be empty".to_string(),
            ));
        }
        let resolved = fs::canonicalize(ws)
            .map_err(|err| SetupError::InvalidWorkspace(format!("{}: {err}", ws.display())))?;
        if !resolved.is_dir() {
            return Err(SetupError::InvalidWorkspace(format!(
                "{} is not a directory",
                resolved.display()
            )));
        }
        if !canonical.contains(&resolved) {
            canonical.push(resolved);
        }
    }

    Ok(canonical)
}

fn generate_token(prefix: &str) -> String {
    format!(
        "{prefix}_{}{}",
        Uuid::new_v4().simple(),
        Uuid::new_v4().simple()
    )
}

fn write_secret_file(path: &Path, content: &str) -> Result<(), SetupError> {
    let parent = match path.parent() {
        Some(p) if !p.as_os_str().is_empty() => p,
        _ => Path::new("."),
    };
    let mut temp = NamedTempFile::new_in(parent)?;
    #[cfg(unix)]
    temp.as_file()
        .set_permissions(fs::Permissions::from_mode(0o600))?;

    temp.as_file_mut().write_all(content.as_bytes())?;
    temp.as_file_mut().flush()?;
    temp.as_file().sync_all()?;

    temp.persist(path).map_err(|err| err.error)?;
    #[cfg(unix)]
    fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;

    Ok(())
}

fn validate_public_host(raw: Option<&str>) -> Result<Option<String>, SetupError> {
    let Some(val) = raw else {
        return Ok(None);
    };
    let trimmed = val.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed
        .chars()
        .any(|c| c.is_whitespace() || c.is_control() || matches!(c, '/' | '?' | '#' | '@' | ','))
    {
        return Err(SetupError::InvalidBindAddr(trimmed.to_string()));
    }
    Ok(Some(trimmed.to_string()))
}

fn validate_ntfy_topic(raw: Option<&str>) -> Result<Option<String>, SetupError> {
    let Some(val) = raw else {
        return Ok(None);
    };
    let trimmed = val.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed
        .chars()
        .any(|c| c.is_whitespace() || c.is_control() || matches!(c, '/' | '?' | '#' | '@' | ','))
    {
        return Err(SetupError::InvalidNtfyTopic(trimmed.to_string()));
    }
    Ok(Some(trimmed.to_string()))
}

fn validate_whisper_model_path(raw: Option<&Path>) -> Result<Option<PathBuf>, SetupError> {
    let Some(path) = raw else {
        return Ok(None);
    };
    let text = path.to_string_lossy();
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.chars().any(char::is_control) {
        return Err(SetupError::InvalidWhisperModelPath(trimmed.to_string()));
    }
    Ok(Some(PathBuf::from(trimmed)))
}

fn detect_lan_ip() -> Option<IpAddr> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("192.0.2.1:80").ok()?;
    let ip = socket.local_addr().ok()?.ip();
    if ip.is_loopback() || ip.is_unspecified() {
        None
    } else {
        Some(ip)
    }
}

fn extract_bind_host(bind_addr: &str) -> String {
    if let Ok(addr) = bind_addr.parse::<SocketAddr>() {
        return addr.ip().to_string();
    }
    if let Some((host, _port)) = bind_addr.rsplit_once(':') {
        return host
            .trim()
            .trim_start_matches('[')
            .trim_end_matches(']')
            .to_string();
    }
    bind_addr.to_string()
}

fn extract_bind_port(bind_addr: &str) -> u16 {
    if let Ok(addr) = bind_addr.parse::<SocketAddr>() {
        return addr.port();
    }
    bind_addr
        .rsplit_once(':')
        .and_then(|(_, p)| p.parse::<u16>().ok())
        .unwrap_or(8765)
}

fn detect_tailscale_ipv4() -> Option<String> {
    let ts_bin = find_executable_in_path("tailscale")?;
    let output = Command::new(ts_bin).args(["ip", "-4"]).output().ok()?;
    if !output.status.success() {
        return None;
    }
    let ip = String::from_utf8_lossy(&output.stdout)
        .lines()
        .next()
        .map(str::trim)
        .unwrap_or_default()
        .to_string();
    if ip.is_empty() { None } else { Some(ip) }
}

fn is_magicdns_host(host: &str) -> bool {
    host.trim()
        .trim_end_matches('.')
        .to_ascii_lowercase()
        .ends_with(".ts.net")
}

fn resolve_advertised_host(
    bind_addr: &str,
    network_mode: &str,
    public_host: Option<&str>,
) -> String {
    resolve_advertised_host_with(
        bind_addr,
        network_mode,
        public_host,
        detect_tailscale_ipv4,
        detect_lan_ip,
    )
}

fn resolve_advertised_host_with<FTsIp, FLan>(
    bind_addr: &str,
    network_mode: &str,
    public_host: Option<&str>,
    tailscale_ip_fn: FTsIp,
    lan_ip_fn: FLan,
) -> String
where
    FTsIp: FnOnce() -> Option<String>,
    FLan: FnOnce() -> Option<IpAddr>,
{
    if let Some(explicit) = public_host.map(str::trim).filter(|s| !s.is_empty()) {
        return explicit.trim_end_matches('.').to_string();
    }

    if network_mode == "tailscale"
        && let Some(ts_ip) = tailscale_ip_fn()
    {
        return ts_ip;
    }

    if let Ok(addr) = bind_addr.parse::<SocketAddr>() {
        if !addr.ip().is_unspecified() && !addr.ip().is_loopback() {
            return addr.ip().to_string();
        }
        if network_mode == "loopback" {
            return if addr.ip().is_unspecified() {
                "127.0.0.1".to_string()
            } else {
                addr.ip().to_string()
            };
        }
        if addr.ip().is_unspecified() || network_mode == "tailscale" {
            if let Some(lan_ip) = lan_ip_fn() {
                return lan_ip.to_string();
            }
            return "127.0.0.1".to_string();
        }
        return addr.ip().to_string();
    }

    let host = extract_bind_host(bind_addr);
    if network_mode != "loopback" && host.eq_ignore_ascii_case("localhost") {
        if let Some(lan_ip) = lan_ip_fn() {
            return lan_ip.to_string();
        }
        return "127.0.0.1".to_string();
    }
    host
}

fn generate_lan_tls_pair(
    output_dir: &Path,
    san_hosts: &[String],
) -> Result<(PathBuf, PathBuf), SetupError> {
    let Some(openssl_bin) = find_executable_in_path("openssl") else {
        return Err(SetupError::MissingOpenSsl);
    };

    let staging = TempDirBuilder::new()
        .prefix(".aipa-tls-")
        .tempdir_in(output_dir)?;
    #[cfg(unix)]
    fs::set_permissions(staging.path(), fs::Permissions::from_mode(0o700))?;

    let staged_cert = staging.path().join("tls-cert.pem");
    let staged_key = staging.path().join("tls-key.pem");

    let mut san_entries = vec!["DNS:localhost".to_string(), "IP:127.0.0.1".to_string()];
    for raw_host in san_hosts {
        let host = raw_host
            .trim()
            .trim_start_matches('[')
            .trim_end_matches(']');
        if host.is_empty()
            || host.eq_ignore_ascii_case("localhost")
            || host == "127.0.0.1"
            || host == "0.0.0.0"
            || host == "::"
            || host == "::1"
        {
            continue;
        }
        let entry = if host.parse::<IpAddr>().is_ok() {
            format!("IP:{host}")
        } else {
            format!("DNS:{host}")
        };
        if !san_entries.contains(&entry) {
            san_entries.push(entry);
        }
    }
    let san_ext = format!("subjectAltName={}", san_entries.join(","));

    let output = Command::new(openssl_bin)
        .args(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout"])
        .arg(&staged_key)
        .arg("-out")
        .arg(&staged_cert)
        .args([
            "-days",
            "365",
            "-subj",
            "/CN=aipa-broker",
            "-addext",
            &san_ext,
            "-addext",
            "basicConstraints=critical,CA:FALSE",
            "-addext",
            "keyUsage=critical,digitalSignature,keyEncipherment",
            "-addext",
            "extendedKeyUsage=serverAuth",
        ])
        .output()?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(SetupError::TlsGeneration(stderr));
    }

    #[cfg(unix)]
    {
        fs::set_permissions(&staged_key, fs::Permissions::from_mode(0o600))?;
        fs::set_permissions(&staged_cert, fs::Permissions::from_mode(0o644))?;
    }

    let cert_path = output_dir.join("tls-cert.pem");
    let key_path = output_dir.join("tls-key.pem");
    fs::rename(&staged_key, &key_path)?;
    fs::rename(&staged_cert, &cert_path)?;

    Ok((cert_path, key_path))
}

fn shell_single_quote(value: &str) -> String {
    let mut out = String::with_capacity(value.len() + 2);
    out.push('\'');
    for ch in value.chars() {
        if ch == '\'' {
            out.push_str("'\\''");
        } else {
            out.push(ch);
        }
    }
    out.push('\'');
    out
}

fn write_env_kv(out: &mut String, key: &str, value: &str) {
    let _ = writeln!(out, "{key}={}", shell_single_quote(value));
}

fn build_env_content(
    config: &BrokerConfig,
    bridge_secret: &str,
    tls_cert: Option<&Path>,
    tls_key: Option<&Path>,
    ntfy_topic: Option<&str>,
    whisper_model: Option<&Path>,
) -> String {
    let joined_workspaces = env::join_paths(&config.allowed_workspaces)
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|_| {
            let sep = if cfg!(windows) { ";" } else { ":" };
            config
                .allowed_workspaces
                .iter()
                .map(|p| p.display().to_string())
                .collect::<Vec<_>>()
                .join(sep)
        });

    let mut out = String::new();
    let _ = writeln!(out, "# AIPA Broker environment configuration (mode 0600)");
    write_env_kv(&mut out, "AIPA_SECURITY_PROFILE", config.profile.as_str());
    write_env_kv(&mut out, "AIPA_AGENT_PROVIDER", &config.agent_provider);
    if config.enabled_agents.len() > 1 {
        write_env_kv(
            &mut out,
            "AIPA_ENABLED_AGENTS",
            &config.enabled_agents.join(","),
        );
    }
    for (agent, roots) in &config.agent_workspaces {
        let joined = env::join_paths(roots)
            .map(|v| v.to_string_lossy().into_owned())
            .unwrap_or_default();
        write_env_kv(
            &mut out,
            &format!("AIPA_AGENT_WORKSPACES_{}", agent.to_ascii_uppercase()),
            &joined,
        );
    }
    write_env_kv(&mut out, "AIPA_TRACKER_PROVIDER", &config.tracker_provider);
    write_env_kv(&mut out, "AIPA_BIND_ADDR", &config.bind_addr);
    if let Some(state_dir) = &config.state_dir {
        write_env_kv(&mut out, "AIPA_STATE_DIR", &state_dir.display().to_string());
        write_env_kv(
            &mut out,
            "AIPA_AUDIT_LOG_PATH",
            &config.audit_log_path.display().to_string(),
        );
    }
    write_env_kv(&mut out, "AIPA_ALLOWED_WORKSPACES", &joined_workspaces);
    write_env_kv(&mut out, "AIPA_TOKEN_HASH", &config.token_hash);
    if let Some(code_hash) = config.pairing_code_hash.as_deref() {
        write_env_kv(&mut out, "AIPA_PAIRING_CODE_HASH", code_hash);
    }
    if let Some(code_exp) = config.pairing_code_expires_at.as_deref() {
        write_env_kv(&mut out, "AIPA_PAIRING_CODE_EXPIRES_AT", code_exp);
    }
    write_env_kv(
        &mut out,
        "AIPA_COPILOT_BRIDGE_URL",
        &config.copilot_bridge_url,
    );
    write_env_kv(&mut out, "AIPA_COPILOT_BRIDGE_SECRET", bridge_secret);

    if let (Some(cert), Some(key)) = (tls_cert, tls_key) {
        write_env_kv(&mut out, "AIPA_TLS_CERT_PATH", &cert.display().to_string());
        write_env_kv(&mut out, "AIPA_TLS_KEY_PATH", &key.display().to_string());
    }

    match config.tracker_provider.as_str() {
        "jira" => {
            write_env_kv(&mut out, "AIPA_JIRA_BASE_URL", "");
            write_env_kv(&mut out, "AIPA_JIRA_EMAIL", "");
            write_env_kv(&mut out, "AIPA_JIRA_API_TOKEN", "");
            write_env_kv(&mut out, "AIPA_JIRA_PROJECT_KEY", "");
        }
        "notion" => {
            write_env_kv(&mut out, "AIPA_NOTION_API_TOKEN", "");
            write_env_kv(&mut out, "AIPA_NOTION_DATABASE_ID", "");
        }
        "local_markdown" => {
            write_env_kv(
                &mut out,
                "AIPA_LOCAL_ROADMAP_PATH",
                &config.local_roadmap_path.display().to_string(),
            );
        }
        _ => {}
    }

    if let Some(topic) = ntfy_topic {
        let base_url = config.ntfy_base_url.as_deref().unwrap_or("https://ntfy.sh");
        write_env_kv(&mut out, "AIPA_NTFY_BASE_URL", base_url);
        write_env_kv(&mut out, "AIPA_NTFY_TOPIC", topic);
    }

    if let Some(model_path) = whisper_model {
        write_env_kv(
            &mut out,
            "AIPA_WHISPER_MODEL",
            &model_path.display().to_string(),
        );
    }

    out
}

fn build_broker_url(bind_addr: &str, network_mode: &str, advertised_host: &str) -> String {
    let clean_host = advertised_host
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim_end_matches('.');

    // When `tailscale` terminates TLS via `tailscale serve --bg http://127.0.0.1:<port>`,
    // clients connect to `https://<node>.<tailnet>.ts.net` on default port 443.
    if network_mode == "tailscale"
        && is_magicdns_host(clean_host)
        && crate::config::is_loopback_bind(bind_addr)
    {
        return format!("https://{clean_host}");
    }

    // `lan_tls` provisions TLS certificates on the broker listener directly;
    // `loopback` and non-Serve `tailscale` URLs serve HTTP on `bind_addr`.
    let scheme = if network_mode == "lan_tls" {
        "https"
    } else {
        "http"
    };
    let port = extract_bind_port(bind_addr);
    let formatted_host = if clean_host.contains(':') {
        format!("[{clean_host}]")
    } else {
        clean_host.to_string()
    };

    format!("{scheme}://{formatted_host}:{port}")
}

fn build_pairing_uri(
    broker_url: &str,
    raw_token: &str,
    pairing_code: &str,
    profile: SecurityProfile,
    agent_provider: &str,
    tracker_provider: &str,
) -> String {
    format!(
        "aipa://pair?url={}&token={}&pair_code={}&profile={}&agent={}&tracker={}",
        percent_encode(broker_url),
        percent_encode(raw_token),
        percent_encode(pairing_code),
        percent_encode(profile.as_str()),
        percent_encode(agent_provider),
        percent_encode(tracker_provider),
    )
}

fn percent_encode(input: &str) -> String {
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

#[derive(Debug, Default)]
struct SetupCliOptions {
    check_only: bool,
    non_interactive: bool,
    help: bool,
    output_dir: Option<PathBuf>,
    profile: Option<SecurityProfile>,
    agent_provider: Option<String>,
    agent_workspaces: BTreeMap<String, Vec<PathBuf>>,
    tracker_provider: Option<String>,
    workspaces: Vec<PathBuf>,
    bind_addr: Option<String>,
    copilot_bridge_port: Option<u16>,
    network_mode: Option<String>,
    public_host: Option<String>,
    ntfy_topic: Option<String>,
    ntfy_auto: bool,
    whisper_model_path: Option<PathBuf>,
}

/// Run the deterministic `aipa-broker setup` CLI workflow.
pub fn run_setup_cli(args: &[String]) -> Result<(), SetupError> {
    let opts = parse_cli_args(args)?;
    if opts.help {
        print_setup_usage();
        return Ok(());
    }

    let report = detect_environment();
    print_environment_report(&report);
    if opts.check_only {
        return Ok(());
    }

    let output_dir = opts
        .output_dir
        .clone()
        .unwrap_or_else(|| PathBuf::from("."));
    let answers = if opts.non_interactive {
        resolve_non_interactive_answers(&opts, &report)?
    } else {
        prompt_interactive_answers(&opts, &report)?
    };

    let outcome =
        write_setup_bundle_with_bridge_port(&output_dir, &answers, opts.copilot_bridge_port)?;
    print_setup_outcome(&outcome);
    if let Some(topic) = answers.ntfy_topic.as_deref() {
        println!("  ntfy topic:  {topic} (subscribe in the ntfy mobile app)");
    }
    Ok(())
}

fn parse_cli_args(args: &[String]) -> Result<SetupCliOptions, SetupError> {
    let mut opts = SetupCliOptions::default();
    let mut idx = 0;

    while idx < args.len() {
        match args[idx].as_str() {
            "--check" => opts.check_only = true,
            "--non-interactive" => opts.non_interactive = true,
            "--help" | "-h" => opts.help = true,
            "--output-dir" => {
                idx += 1;
                opts.output_dir = Some(PathBuf::from(next_arg(args, idx, "--output-dir")?));
            }
            "--profile" => {
                idx += 1;
                opts.profile = Some(parse_profile(next_arg(args, idx, "--profile")?)?);
            }
            "--agent" | "--agents" => {
                idx += 1;
                opts.agent_provider = Some(next_arg(args, idx, "--agent")?.to_string());
            }
            "--agent-workspace" => {
                idx += 1;
                let raw = next_arg(args, idx, "--agent-workspace")?;
                let (agent, path) = raw.split_once('=').ok_or_else(|| {
                    SetupError::InvalidArgs(format!(
                        "--agent-workspace expects AGENT=PATH, got '{raw}'"
                    ))
                })?;
                opts.agent_workspaces
                    .entry(agent.trim().to_string())
                    .or_default()
                    .push(PathBuf::from(path.trim()));
            }
            "--tracker" => {
                idx += 1;
                opts.tracker_provider = Some(next_arg(args, idx, "--tracker")?.to_string());
            }
            "--workspace" => {
                idx += 1;
                opts.workspaces
                    .push(PathBuf::from(next_arg(args, idx, "--workspace")?));
            }
            "--workspaces" => {
                idx += 1;
                let list = next_arg(args, idx, "--workspaces")?;
                for item in env::split_paths(list).filter(|p| !p.as_os_str().is_empty()) {
                    opts.workspaces.push(item);
                }
            }
            "--bind-addr" => {
                idx += 1;
                opts.bind_addr = Some(next_arg(args, idx, "--bind-addr")?.to_string());
            }
            "--copilot-bridge-port" => {
                idx += 1;
                let raw = next_arg(args, idx, "--copilot-bridge-port")?;
                let port = raw
                    .parse::<u16>()
                    .ok()
                    .filter(|port| *port >= 1024)
                    .ok_or_else(|| {
                        SetupError::InvalidArgs(
                            "--copilot-bridge-port must be an integer from 1024 to 65535"
                                .to_string(),
                        )
                    })?;
                opts.copilot_bridge_port = Some(port);
            }
            "--network-mode" => {
                idx += 1;
                opts.network_mode = Some(next_arg(args, idx, "--network-mode")?.to_string());
            }
            "--public-host" => {
                idx += 1;
                opts.public_host = Some(next_arg(args, idx, "--public-host")?.to_string());
            }
            "--ntfy-topic" => {
                idx += 1;
                opts.ntfy_topic = Some(next_arg(args, idx, "--ntfy-topic")?.to_string());
            }
            "--ntfy-auto" => {
                opts.ntfy_auto = true;
            }
            "--whisper-model" => {
                idx += 1;
                opts.whisper_model_path =
                    Some(PathBuf::from(next_arg(args, idx, "--whisper-model")?));
            }
            unknown => {
                return Err(SetupError::InvalidArgs(format!(
                    "unknown flag '{unknown}' (run with --help)"
                )));
            }
        }
        idx += 1;
    }

    Ok(opts)
}

fn next_arg<'a>(args: &'a [String], idx: usize, flag: &str) -> Result<&'a str, SetupError> {
    args.get(idx)
        .map(String::as_str)
        .ok_or_else(|| SetupError::InvalidArgs(format!("missing value for {flag}")))
}

fn parse_profile(raw: &str) -> Result<SecurityProfile, SetupError> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "enterprise_safe" | "enterprise" => Ok(SecurityProfile::EnterpriseSafe),
        "personal" => Ok(SecurityProfile::Personal),
        other => Err(SetupError::InvalidArgs(format!(
            "invalid profile '{other}' (expected enterprise_safe or personal)"
        ))),
    }
}

fn resolve_non_interactive_answers(
    opts: &SetupCliOptions,
    report: &EnvironmentReport,
) -> Result<SetupAnswers, SetupError> {
    let workspaces = if opts.workspaces.is_empty() {
        vec![env::current_dir()?]
    } else {
        opts.workspaces.clone()
    };

    let ntfy_topic = if opts.ntfy_topic.is_some() {
        opts.ntfy_topic.clone()
    } else if opts.ntfy_auto {
        Some(generate_random_ntfy_topic())
    } else {
        None
    };

    Ok(SetupAnswers {
        profile: opts.profile.unwrap_or(SecurityProfile::EnterpriseSafe),
        agent_provider: opts
            .agent_provider
            .clone()
            .unwrap_or_else(|| "copilot".to_string()),
        tracker_provider: opts
            .tracker_provider
            .clone()
            .unwrap_or_else(|| "none".to_string()),
        workspaces,
        bind_addr: opts
            .bind_addr
            .clone()
            .unwrap_or_else(|| "127.0.0.1:8765".to_string()),
        network_mode: opts
            .network_mode
            .clone()
            .unwrap_or_else(|| "loopback".to_string()),
        public_host: opts.public_host.clone(),
        ntfy_topic,
        whisper_model_path: opts
            .whisper_model_path
            .clone()
            .or_else(|| report.whisper_model.clone()),
        agent_workspaces: opts.agent_workspaces.clone(),
    })
}

fn generate_random_ntfy_topic() -> String {
    format!("aipa-{}", uuid::Uuid::new_v4().simple())
}

fn prompt_interactive_answers(
    opts: &SetupCliOptions,
    report: &EnvironmentReport,
) -> Result<SetupAnswers, SetupError> {
    let stdin = io::stdin();
    let mut reader = stdin.lock();
    let mut stdout = io::stdout();

    let default_profile = opts.profile.unwrap_or(SecurityProfile::EnterpriseSafe);
    let profile = match opts.profile {
        Some(p) => p,
        None => {
            let input = prompt_line(
                &mut reader,
                &mut stdout,
                "Security profile [enterprise_safe/personal]",
                default_profile.as_str(),
            )?;
            parse_profile(&input)?
        }
    };

    let agent_provider = match &opts.agent_provider {
        Some(val) => val.clone(),
        None => prompt_line(
            &mut reader,
            &mut stdout,
            "Agents (first is default) [copilot/antigravity/copilot,antigravity]",
            "copilot",
        )?,
    };

    let tracker_options = if profile.is_enterprise_safe() {
        "none/jira/local_markdown"
    } else {
        "none/jira/local_markdown/notion"
    };
    let tracker_provider = match &opts.tracker_provider {
        Some(val) => val.clone(),
        None => prompt_line(
            &mut reader,
            &mut stdout,
            &format!("Tracker provider [{tracker_options}]"),
            "none",
        )?,
    };

    let workspaces = if !opts.workspaces.is_empty() {
        opts.workspaces.clone()
    } else {
        let cwd = env::current_dir()?;
        let default_ws = cwd.display().to_string();
        let sep_hint = if cfg!(windows) {
            "semicolon-separated paths"
        } else {
            "colon-separated paths"
        };
        let prompt_label = format!("Allowed workspaces ({sep_hint})");
        let raw_ws = prompt_line(&mut reader, &mut stdout, &prompt_label, &default_ws)?;
        env::split_paths(&raw_ws)
            .filter(|p| !p.as_os_str().is_empty())
            .collect()
    };

    let mut agent_workspaces = opts.agent_workspaces.clone();
    let agents = normalize_agent_list(&agent_provider)?;
    if agents.len() > 1 {
        for agent in agents {
            if !agent_workspaces
                .keys()
                .any(|name| normalize_agent_id(name) == Some(agent))
            {
                let separator = if cfg!(windows) { ";" } else { ":" };
                let raw = prompt_line(
                    &mut reader,
                    &mut stdout,
                    &format!("Allowed workspaces for {agent} ({separator}-separated; required)"),
                    "",
                )?;
                agent_workspaces.insert(
                    agent.to_string(),
                    env::split_paths(&raw)
                        .filter(|path| !path.as_os_str().is_empty())
                        .collect(),
                );
            }
        }
    }

    let network_mode = match &opts.network_mode {
        Some(val) => val.clone(),
        None => prompt_line(
            &mut reader,
            &mut stdout,
            "Network mode [loopback/tailscale/lan_tls]",
            "loopback",
        )?,
    };

    // Under enterprise_safe, both `loopback` and Tailscale Serve (`tailscale`) bind loopback
    // (`127.0.0.1:8765`) so TLS terminates either locally or on Tailscale's WireGuard edge.
    let default_bind = if network_mode.trim().eq_ignore_ascii_case("lan_tls") {
        "0.0.0.0:8765"
    } else {
        "127.0.0.1:8765"
    };
    let bind_addr = match &opts.bind_addr {
        Some(val) => val.clone(),
        None => prompt_line(&mut reader, &mut stdout, "Bind address", default_bind)?,
    };

    let ntfy_topic = if let Some(val) = &opts.ntfy_topic {
        Some(val.clone())
    } else if opts.ntfy_auto {
        Some(generate_random_ntfy_topic())
    } else {
        let input = prompt_line(
            &mut reader,
            &mut stdout,
            "Optional ntfy push topic (enter 'auto' for random private topic, or leave blank)",
            "",
        )?;
        let trimmed = input.trim();
        if trimmed.is_empty() {
            None
        } else if trimmed.eq_ignore_ascii_case("auto") {
            Some(generate_random_ntfy_topic())
        } else {
            Some(trimmed.to_string())
        }
    };

    let whisper_model_path = match &opts.whisper_model_path {
        Some(path) => Some(path.clone()),
        None => {
            let default_model = report
                .whisper_model
                .as_ref()
                .map(|p| p.display().to_string())
                .unwrap_or_default();
            let input = prompt_line(
                &mut reader,
                &mut stdout,
                "Optional Whisper GGML model path (leave blank for default)",
                &default_model,
            )?;
            let trimmed = input.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(PathBuf::from(trimmed))
            }
        }
    };

    Ok(SetupAnswers {
        profile,
        agent_provider,
        tracker_provider,
        workspaces,
        bind_addr,
        network_mode,
        public_host: opts.public_host.clone(),
        ntfy_topic,
        whisper_model_path,
        agent_workspaces,
    })
}

fn prompt_line(
    reader: &mut impl BufRead,
    stdout: &mut impl io::Write,
    label: &str,
    default: &str,
) -> Result<String, SetupError> {
    write!(stdout, "{label} [{default}]: ")?;
    stdout.flush()?;
    let mut line = String::new();
    reader.read_line(&mut line)?;
    let trimmed = line.trim();
    if trimmed.is_empty() {
        Ok(default.to_string())
    } else {
        Ok(trimmed.to_string())
    }
}

fn print_environment_report(report: &EnvironmentReport) {
    println!("Environment check:");
    for tool in [
        &report.code,
        &report.gh,
        &report.whisper_cli,
        &report.ffmpeg,
        &report.tailscale,
        &report.openssl,
    ] {
        if let Some(path) = &tool.path {
            println!("  [OK]      {:<12} {}", tool.name, path.display());
        } else {
            println!("  [MISSING] {:<12} not found in PATH", tool.name);
        }
    }
    if let Some(model_path) = &report.whisper_model {
        println!(
            "  [OK]      {:<12} {}",
            "whisper-ggml",
            model_path.display()
        );
    } else {
        println!(
            "  [MISSING] {:<12} ~/.aipa/models/ggml-small.bin not found",
            "whisper-ggml"
        );
    }
}

fn print_setup_outcome(outcome: &SetupOutcome) {
    println!();
    println!("Setup complete (zero-agent deterministic mode):");
    println!("  Config file: {}", outcome.config_path.display());
    println!("  Env file:    {} (mode 0600)", outcome.env_path.display());
    if let (Some(cert), Some(key)) = (&outcome.tls_cert_path, &outcome.tls_key_path) {
        println!("  TLS cert:    {}", cert.display());
        println!("  TLS key:     {} (mode 0600)", key.display());
    }
    println!("  Profile:     {}", outcome.profile.as_str());
    println!("  Agent:       {}", outcome.agent_provider);
    println!("  Tracker:     {}", outcome.tracker_provider);
    println!("  Broker URL:  {}", outcome.broker_url);
    println!();
    println!("Pairing URI (scan or paste into AIPA mobile/Watch):");
    println!("  {}", outcome.pairing_uri);
    println!();
    println!("Note: Bridge and tracker secrets were written to .env only and are not echoed here.");
}

fn print_setup_usage() {
    println!("Usage: aipa-broker setup [OPTIONS]");
    println!("  --check                  Check environment binaries and exit");
    println!("  --non-interactive        Write config from flags/defaults without prompting");
    println!("  --output-dir <DIR>       Target directory for aipa.toml and .env (default: .)");
    println!("  --profile <PROFILE>      enterprise_safe | personal");
    println!("  --agent <AGENTS>         Comma-separated enabled agents (first is default)");
    println!(
        "  --agent-workspace <A=P>  Restrict agent A to workspace P (repeatable; required per agent for multi-agent)"
    );
    println!("  --tracker <TRACKER>      none | jira | local_markdown | notion");
    println!("  --workspace <PATH>       Allowed workspace directory (repeatable)");
    println!("  --workspaces <P1:P2>     Colon-separated allowed workspace directories");
    println!("  --bind-addr <HOST:PORT>  Broker listen address (default: 127.0.0.1:8765)");
    println!("  --copilot-bridge-port <PORT>  Local Copilot bridge port (default: 8766)");
    println!("  --network-mode <MODE>    loopback | tailscale | lan_tls");
    println!(
        "  --public-host <HOST>     Optional reachable LAN/Tailscale host for pairing URI & SAN"
    );
    println!("  --ntfy-topic <TOPIC>     Optional ntfy push notification topic");
    println!("  --ntfy-auto              Generate a high-entropy random ntfy topic");
    println!("  --whisper-model <PATH>   Optional local GGML whisper model path");
}
