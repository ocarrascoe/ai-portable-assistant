use std::env;
use std::fs;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use serde_json::Value;
use tokio::net::TcpStream;
use tokio::time::timeout;

const TCP_PROBE_TIMEOUT: Duration = Duration::from_millis(400);

/// Resolved Antigravity 2.0 Language Server connection credentials.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AntigravityCredentials {
    pub base_url: String,
    pub csrf_token: String,
}

/// Optional discovery overrides passed by config or direct provider construction.
#[derive(Debug, Clone, Default)]
pub struct DiscoveryOptions {
    pub hub_url: Option<String>,
    pub ls_addr: Option<String>,
    pub csrf_token: Option<String>,
    pub daemon_dir: Option<PathBuf>,
}

/// Discover active Antigravity Language Server credentials.
///
/// Resolution order:
/// 1. Explicit `ls_addr` + `csrf_token` overrides
/// 2. Explicit `hub_url` override
/// 3. Runtime `AIPA_ANTIGRAVITY_LS_ADDR` + `AIPA_ANTIGRAVITY_CSRF_TOKEN` (when `daemon_dir` is unset)
/// 4. Scanning `daemon_dir` (or `AIPA_ANTIGRAVITY_DAEMON_DIR`, else `$HOME/.gemini/antigravity/daemon`)
///    for `hub_*.json` / `ls_*.json` sorted by modification time descending and verified via TCP connect.
pub async fn discover_credentials(opts: &DiscoveryOptions) -> Option<AntigravityCredentials> {
    if let (Some(addr), Some(token)) = (
        non_empty(opts.ls_addr.as_deref()),
        non_empty(opts.csrf_token.as_deref()),
    ) {
        return Some(AntigravityCredentials {
            base_url: normalize_base_url(addr),
            csrf_token: token.to_string(),
        });
    }

    if let Some(hub_url) = non_empty(opts.hub_url.as_deref()) {
        return Some(AntigravityCredentials {
            base_url: normalize_base_url(hub_url),
            csrf_token: non_empty(opts.csrf_token.as_deref())
                .unwrap_or_default()
                .to_string(),
        });
    }

    if opts.daemon_dir.is_none()
        && let (Some(addr), Some(token)) = (
            env_non_empty("AIPA_ANTIGRAVITY_LS_ADDR"),
            env_non_empty("AIPA_ANTIGRAVITY_CSRF_TOKEN"),
        )
    {
        return Some(AntigravityCredentials {
            base_url: normalize_base_url(&addr),
            csrf_token: token,
        });
    }

    let daemon_dir = opts
        .daemon_dir
        .clone()
        .or_else(|| env_non_empty("AIPA_ANTIGRAVITY_DAEMON_DIR").map(PathBuf::from))
        .or_else(default_daemon_dir)?;

    if !daemon_dir.is_dir() {
        return None;
    }

    for candidate in collect_daemon_candidates(&daemon_dir) {
        if let Some((port, csrf_token)) = parse_daemon_file(&candidate)
            && is_tcp_listening(port).await
        {
            return Some(AntigravityCredentials {
                base_url: format!("http://127.0.0.1:{port}"),
                csrf_token,
            });
        }
    }

    None
}

/// Resolve the default daemon discovery directory under the current user's home directory.
#[must_use]
pub fn default_daemon_dir() -> Option<PathBuf> {
    env::var_os("HOME")
        .filter(|v| !v.is_empty())
        .or_else(|| env::var_os("USERPROFILE").filter(|v| !v.is_empty()))
        .map(|home| {
            PathBuf::from(home)
                .join(".gemini")
                .join("antigravity")
                .join("daemon")
        })
}

fn normalize_base_url(raw: &str) -> String {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else {
        format!("http://{trimmed}")
    }
}

fn non_empty(raw: Option<&str>) -> Option<&str> {
    raw.map(str::trim).filter(|s| !s.is_empty())
}

fn env_non_empty(var: &str) -> Option<String> {
    env::var(var)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

fn collect_daemon_candidates(daemon_dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(daemon_dir) else {
        return Vec::new();
    };

    let mut candidates: Vec<(SystemTime, PathBuf)> = entries
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            if !(name.starts_with("hub_") || name.starts_with("ls_")) || !name.ends_with(".json") {
                return None;
            }
            if !path.is_file() {
                return None;
            }
            let modified = entry
                .metadata()
                .and_then(|meta| meta.modified())
                .unwrap_or(SystemTime::UNIX_EPOCH);
            Some((modified, path))
        })
        .collect();

    candidates.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    candidates.into_iter().map(|(_, path)| path).collect()
}

fn parse_daemon_file(path: &Path) -> Option<(u16, String)> {
    let raw = fs::read_to_string(path).ok()?;
    let parsed: Value = serde_json::from_str(&raw).ok()?;
    let port = parsed
        .get("httpPort")
        .and_then(|v| {
            v.as_u64()
                .and_then(|n| u16::try_from(n).ok())
                .or_else(|| v.as_str().and_then(|s| s.trim().parse::<u16>().ok()))
        })
        .filter(|&p| p > 0)?;

    let csrf_token = parsed
        .get("csrfToken")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())?
        .to_string();

    Some((port, csrf_token))
}

async fn is_tcp_listening(port: u16) -> bool {
    let addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port);
    matches!(
        timeout(TCP_PROBE_TIMEOUT, TcpStream::connect(addr)).await,
        Ok(Ok(_))
    )
}
