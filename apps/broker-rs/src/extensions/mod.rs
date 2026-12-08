use std::sync::Arc;

use axum::Router;

use crate::AppState;
use crate::config::SecurityProfile;

/// Self-contained extension module mounted under `/v1/ext/{id}`.
pub trait ExtensionModule: Send + Sync {
    /// Stable URL-safe extension identifier (mounted at `/v1/ext/{id}`).
    fn id(&self) -> &'static str;

    /// Whether this extension may be mounted when running under `SecurityProfile::EnterpriseSafe`.
    fn allowed_in_enterprise_safe(&self) -> bool;

    /// Build the Axum sub-router for this extension. Mounted behind `verify_token`.
    fn router(&self, state: Arc<AppState>) -> Router<Arc<AppState>>;
}

/// Default built-in extensions shipped in core (empty so core stays lean and generic).
#[must_use]
pub fn default_extensions() -> Vec<Arc<dyn ExtensionModule>> {
    Vec::new()
}

/// Return the subset of registered extensions permitted under `profile`, deduplicated by ID.
#[must_use]
pub fn permitted_extensions(
    extensions: &[Arc<dyn ExtensionModule>],
    profile: SecurityProfile,
) -> Vec<Arc<dyn ExtensionModule>> {
    let mut seen = Vec::with_capacity(extensions.len());
    let mut allowed = Vec::with_capacity(extensions.len());
    for ext in extensions {
        if profile.is_enterprise_safe() && !ext.allowed_in_enterprise_safe() {
            continue;
        }
        let clean_id = ext.id().trim_matches('/');
        if clean_id.is_empty() || clean_id.contains('/') || seen.contains(&clean_id) {
            continue;
        }
        seen.push(clean_id);
        allowed.push(Arc::clone(ext));
    }
    allowed
}
