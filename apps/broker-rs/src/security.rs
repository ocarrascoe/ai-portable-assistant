use std::fmt::Write as _;
use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Write as _};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use axum::Json;
use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use thiserror::Error;

use crate::AppState;

pub const TOKEN_HEADER: &str = "X-Aipa-Token";

#[derive(Debug, Error)]
pub enum SecurityError {
    #[error("workspace path is empty")]
    EmptyPath,
    #[error("no allowed workspaces configured")]
    NoAllowedWorkspaces,
    #[error("workspace access denied: path is outside allowed workspaces")]
    OutsideAllowedWorkspaces,
    #[error("workspace path resolution failed: {0}")]
    Io(#[from] std::io::Error),
}

impl IntoResponse for SecurityError {
    fn into_response(self) -> Response {
        let body = serde_json::json!({
            "error": "forbidden",
            "message": self.to_string(),
        });
        (StatusCode::FORBIDDEN, Json(body)).into_response()
    }
}

/// Compute lowercase hex-encoded SHA-256 digest of a raw bearer/API token.
#[must_use]
pub fn hash_token(raw: &str) -> String {
    let digest = Sha256::digest(raw.as_bytes());
    let mut out = String::with_capacity(digest.len() * 2);
    for byte in digest {
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

/// Constant-time verification of a raw token against a stored SHA-256 hex digest.
#[must_use]
pub fn verify_token_digest(raw_token: &str, expected_hash: &str) -> bool {
    let normalized_expected = expected_hash.trim().to_ascii_lowercase();
    if raw_token.is_empty() || normalized_expected.is_empty() {
        return false;
    }
    let candidate = hash_token(raw_token);
    bool::from(candidate.as_bytes().ct_eq(normalized_expected.as_bytes()))
}

/// Axum middleware enforcing `X-Aipa-Token` authentication in constant time.
pub async fn verify_token(
    State(state): State<Arc<AppState>>,
    request: Request,
    next: Next,
) -> Result<Response, StatusCode> {
    let Some(header_val) = request.headers().get(TOKEN_HEADER) else {
        return Err(StatusCode::UNAUTHORIZED);
    };
    let Ok(raw_token) = header_val.to_str() else {
        return Err(StatusCode::UNAUTHORIZED);
    };

    if !verify_token_digest(raw_token, &state.config.token_hash) {
        return Err(StatusCode::UNAUTHORIZED);
    }

    Ok(next.run(request).await)
}

/// Canonicalize `requested` and ensure it resides inside one of `base_roots`.
///
/// Handles both existing paths and non-existent leaf targets inside an existing parent
/// directory while blocking symlink escapes, dangling symlinks, and parent traversal.
pub fn resolve_safe_workspace(
    base_roots: &[PathBuf],
    requested: &Path,
) -> Result<PathBuf, SecurityError> {
    if base_roots.is_empty() {
        return Err(SecurityError::NoAllowedWorkspaces);
    }
    if requested.as_os_str().is_empty() {
        return Err(SecurityError::EmptyPath);
    }

    let canonical_roots: Vec<PathBuf> = base_roots
        .iter()
        .filter_map(|root| fs::canonicalize(root).ok())
        .collect();
    if canonical_roots.is_empty() {
        return Err(SecurityError::NoAllowedWorkspaces);
    }

    let resolved = match fs::canonicalize(requested) {
        Ok(canonical) => canonical,
        Err(err) if err.kind() == ErrorKind::NotFound => {
            // Never fall back to parent resolution for a dangling symlink.
            if let Ok(meta) = fs::symlink_metadata(requested)
                && meta.file_type().is_symlink()
            {
                return Err(SecurityError::OutsideAllowedWorkspaces);
            }

            let Some(Component::Normal(leaf)) = requested.components().next_back() else {
                return Err(SecurityError::OutsideAllowedWorkspaces);
            };

            let parent = match requested.parent() {
                Some(p) if !p.as_os_str().is_empty() => p,
                _ => Path::new("."),
            };

            let canonical_parent = fs::canonicalize(parent).map_err(|parent_err| {
                if parent_err.kind() == ErrorKind::NotFound {
                    SecurityError::OutsideAllowedWorkspaces
                } else {
                    SecurityError::Io(parent_err)
                }
            })?;

            canonical_parent.join(leaf)
        }
        Err(err) => return Err(SecurityError::Io(err)),
    };

    if canonical_roots
        .iter()
        .any(|root| resolved.starts_with(root))
    {
        Ok(resolved)
    } else {
        Err(SecurityError::OutsideAllowedWorkspaces)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuditEntry {
    pub timestamp: String,
    pub device_id: String,
    pub action: String,
    pub outcome: String,
}

impl AuditEntry {
    #[must_use]
    pub fn new(
        device_id: impl Into<String>,
        action: impl Into<String>,
        outcome: impl Into<String>,
    ) -> Self {
        Self {
            timestamp: Utc::now().to_rfc3339(),
            device_id: device_id.into(),
            action: action.into(),
            outcome: outcome.into(),
        }
    }
}

/// Append a single JSON line entry to the local append-only `audit.jsonl` file.
pub fn append_audit_log(path: &Path, entry: &AuditEntry) -> Result<(), std::io::Error> {
    if let Some(parent) = path.parent()
        && !parent.as_os_str().is_empty()
    {
        fs::create_dir_all(parent)?;
    }

    let mut line = serde_json::to_vec(entry).map_err(std::io::Error::other)?;
    line.push(b'\n');

    let mut file = OpenOptions::new().create(true).append(true).open(path)?;
    file.write_all(&line)?;
    Ok(())
}
