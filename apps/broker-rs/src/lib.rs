pub mod approval_auth;
pub mod config;
pub mod extensions;
pub mod notification_history;
pub mod notifications;
pub mod providers;
pub mod routes;
pub mod security;
pub mod session_extras;
pub mod setup_wizard;
pub mod task_specs;
pub mod watcher;

use std::fmt;
use std::io;
use std::net::SocketAddr;
use std::path::Path;
use std::sync::Arc;
use std::time::Instant;

use axum::extract::State;
use axum::http::HeaderMap;
use axum::routing::{get, post};
use axum::{Json, Router, middleware};
use axum_server::tls_rustls::RustlsConfig;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use tokio::sync::broadcast;

use crate::approval_auth::ApprovalAuthority;
use crate::config::{BrokerConfig, SecurityProfile};
use crate::extensions::{ExtensionModule, default_extensions, permitted_extensions};
use crate::notification_history::NotificationCenterStore;
#[cfg(unix)]
use crate::providers::agent::agent_host::AgentHostProvider;
use crate::providers::agent::antigravity::AntigravityProvider;
use crate::providers::agent::cli_agent::CliAgentProvider;
use crate::providers::agent::copilot::GitHubCopilotProvider;
use crate::providers::agent::router::AgentRouter;
use crate::providers::agent::{AgentProvider, AgentStatus};
use crate::providers::tracker::{TaskTrackerProvider, build_tracker_provider};
use crate::routes::agents::{StateStreamEvent, extract_device_id, record_audit};

const STATE_STREAM_CAPACITY: usize = 64;

#[derive(Clone)]
pub struct AppState {
    pub config: BrokerConfig,
    pub agent_provider: Arc<dyn AgentProvider>,
    pub tracker_provider: Arc<dyn TaskTrackerProvider>,
    pub state_tx: broadcast::Sender<StateStreamEvent>,
    pub extensions: Vec<Arc<dyn ExtensionModule>>,
    pub notification_store: Arc<NotificationCenterStore>,
    pub approval_authority: Arc<ApprovalAuthority>,
    pub auth_rate_limiter: Arc<security::AuthRateLimiter>,
    pub started_at: Instant,
}

impl fmt::Debug for AppState {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let ext_ids: Vec<&str> = self.extensions.iter().map(|ext| ext.id()).collect();
        f.debug_struct("AppState")
            .field("config", &self.config)
            .field("agent_provider", &self.agent_provider.provider_id())
            .field("tracker_provider", &self.tracker_provider.provider_id())
            .field("extensions", &ext_ids)
            .finish()
    }
}

impl AppState {
    #[must_use]
    pub fn new(config: BrokerConfig) -> Self {
        #[cfg(not(unix))]
        assert!(
            !config.copilot_agent_host,
            "Copilot Agent Host is supported only on Unix"
        );
        let providers: Vec<Arc<dyn AgentProvider>> = config
            .enabled_agent_ids()
            .into_iter()
            .map(|id| -> Arc<dyn AgentProvider> {
                let scoped = config.scoped_to_agent(id);
                match id {
                    "antigravity" => Arc::new(AntigravityProvider::from_config(&scoped)),
                    "claude" => Arc::new(CliAgentProvider::claude_from_config(&scoped)),
                    "codex" => Arc::new(CliAgentProvider::codex_from_config(&scoped)),
                    "custom" => Arc::new(CliAgentProvider::custom_from_config(&scoped)),
                    #[cfg(unix)]
                    "copilot" if scoped.copilot_agent_host => {
                        Arc::new(AgentHostProvider::from_config(&scoped))
                    }
                    _ => Arc::new(GitHubCopilotProvider::from_config(&scoped)),
                }
            })
            .collect();
        let agent_provider: Arc<dyn AgentProvider> = Arc::new(AgentRouter::new(providers));
        Self::with_provider(config, agent_provider)
    }

    #[must_use]
    pub fn with_provider(config: BrokerConfig, agent_provider: Arc<dyn AgentProvider>) -> Self {
        let tracker_provider = build_tracker_provider(&config);
        Self::with_providers(config, agent_provider, tracker_provider)
    }

    #[must_use]
    pub fn with_providers(
        config: BrokerConfig,
        agent_provider: Arc<dyn AgentProvider>,
        tracker_provider: Arc<dyn TaskTrackerProvider>,
    ) -> Self {
        Self::with_extensions(
            config,
            agent_provider,
            tracker_provider,
            default_extensions(),
        )
    }

    #[must_use]
    pub fn with_extensions(
        config: BrokerConfig,
        agent_provider: Arc<dyn AgentProvider>,
        tracker_provider: Arc<dyn TaskTrackerProvider>,
        extensions: Vec<Arc<dyn ExtensionModule>>,
    ) -> Self {
        let (state_tx, _) = broadcast::channel(STATE_STREAM_CAPACITY);
        let state_dir = config.broker_state_dir();
        let notification_store = Arc::new(NotificationCenterStore::new(state_dir));
        let approval_authority = Arc::new(ApprovalAuthority::with_pairing_window(
            state_dir,
            config.pairing_code_hash.as_deref(),
            config.pairing_code_expires_at.as_deref(),
        ));
        let auth_rate_limiter = Arc::new(security::AuthRateLimiter::default());
        Self {
            config,
            agent_provider,
            tracker_provider,
            state_tx,
            extensions,
            notification_store,
            approval_authority,
            auth_rate_limiter,
            started_at: Instant::now(),
        }
    }

    #[must_use]
    pub fn with_extra_extensions(
        mut self,
        extra: impl IntoIterator<Item = Arc<dyn ExtensionModule>>,
    ) -> Self {
        self.extensions.extend(extra);
        self
    }
}

#[derive(Debug, Serialize)]
pub struct HealthResponse {
    pub status: &'static str,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct CapabilitiesFeatures {
    pub voice: bool,
    pub trackers: bool,
    pub enterprise_safe: bool,
    #[serde(default)]
    pub approval_signing_required: bool,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct CapabilitiesResponse {
    pub profile: SecurityProfile,
    /// Default agent for new chats.
    pub agent_provider: String,
    pub tracker_provider: String,
    pub agent_connected: bool,
    pub features: CapabilitiesFeatures,
    #[serde(default)]
    pub extensions: Vec<String>,
    /// Every enabled agent; clients let the user pick one when starting a chat.
    #[serde(default)]
    pub agents: Vec<AgentStatus>,
}

#[derive(Debug, Default, Deserialize)]
pub struct OnboardingPairRequest {
    #[serde(default)]
    pub device_id: Option<String>,
    #[serde(default)]
    pub device_name: Option<String>,
    #[serde(default)]
    pub device_public_key: Option<String>,
    #[serde(default)]
    pub pairing_code: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct OnboardingPairResponse {
    pub paired: bool,
    pub device_id: String,
    pub device_key_registered: bool,
    pub profile: SecurityProfile,
    pub agent_provider: String,
    pub tracker_provider: String,
    pub agent_connected: bool,
    pub features: CapabilitiesFeatures,
    pub paired_at: String,
}

/// Build the Axum router with unauthenticated `/health` and token-protected `/v1/*` routes.
pub fn build_router(state: Arc<AppState>) -> Router {
    let mut protected = Router::new()
        .route("/v1/capabilities", get(capabilities_handler))
        .route("/v1/onboarding/pair", post(onboarding_pair_handler))
        .merge(routes::agents::router())
        .merge(routes::notifications::router())
        .merge(routes::trackers::router())
        .merge(routes::audio::router());

    for ext in permitted_extensions(&state.extensions, state.config.profile) {
        let prefix = format!("/v1/ext/{}", ext.id().trim_matches('/'));
        protected = protected.nest(&prefix, ext.router(state.clone()));
    }

    let protected = protected.route_layer(middleware::from_fn_with_state(
        state.clone(),
        security::verify_token,
    ));

    Router::new()
        .route("/health", get(health_handler))
        .merge(protected)
        .with_state(state)
}

async fn health_handler() -> Json<HealthResponse> {
    Json(HealthResponse { status: "ok" })
}

async fn capabilities_handler(State(state): State<Arc<AppState>>) -> Json<CapabilitiesResponse> {
    let cfg = &state.config;
    let agents = state.agent_provider.agent_statuses().await;
    let agent_connected = agents.iter().any(|agent| agent.connected);
    let extensions = permitted_extensions(&state.extensions, cfg.profile)
        .into_iter()
        .map(|ext| ext.id().trim_matches('/').to_string())
        .collect();

    Json(CapabilitiesResponse {
        profile: cfg.profile,
        agent_provider: cfg.default_agent_id().to_string(),
        tracker_provider: cfg.tracker_provider.clone(),
        agent_connected,
        features: build_capabilities_features(cfg),
        extensions,
        agents,
    })
}

async fn onboarding_pair_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    payload: Option<Json<OnboardingPairRequest>>,
) -> axum::response::Response {
    use axum::response::IntoResponse as _;

    let header_device_id = extract_device_id(&headers);
    let body_device_id = payload
        .as_ref()
        .and_then(|Json(req)| req.device_id.as_deref().or(req.device_name.as_deref()))
        .map(str::trim)
        .filter(|val| !val.is_empty());

    let device_id = if header_device_id != "unknown-device" {
        header_device_id
    } else if let Some(body_id) = body_device_id {
        body_id.to_string()
    } else {
        header_device_id
    };

    let mut device_key_registered = false;
    if let Some(pubkey) = payload
        .as_ref()
        .and_then(|Json(req)| req.device_public_key.as_deref())
        .map(str::trim)
        .filter(|val| !val.is_empty())
    {
        let pairing_code = payload
            .as_ref()
            .and_then(|Json(req)| req.pairing_code.as_deref());
        if let Err(err) = state
            .approval_authority
            .register_device(
                &device_id,
                pubkey,
                pairing_code,
                state.config.profile.is_enterprise_safe(),
            )
            .await
        {
            record_audit(&state, &device_id, "onboarding_pair", "enrollment_denied");
            return err.into_response();
        }
        device_key_registered = true;
    }

    record_audit(&state, &device_id, "onboarding_pair", "paired");

    let cfg = &state.config;
    let agent_connected = state.agent_provider.health_check().await.unwrap_or(false);

    Json(OnboardingPairResponse {
        paired: true,
        device_id,
        device_key_registered,
        profile: cfg.profile,
        agent_provider: cfg.default_agent_id().to_string(),
        tracker_provider: cfg.tracker_provider.clone(),
        agent_connected,
        features: build_capabilities_features(cfg),
        paired_at: Utc::now().to_rfc3339(),
    })
    .into_response()
}

fn build_capabilities_features(cfg: &BrokerConfig) -> CapabilitiesFeatures {
    CapabilitiesFeatures {
        voice: true,
        trackers: cfg.trackers_enabled(),
        enterprise_safe: cfg.profile.is_enterprise_safe(),
        approval_signing_required: cfg.profile.is_enterprise_safe(),
    }
}

/// Load a Rustls TLS server configuration from PEM certificate and private key files.
pub async fn build_rustls_config(cert_path: &Path, key_path: &Path) -> io::Result<RustlsConfig> {
    // Use ring so builds remain portable on hosts without cmake/aws-lc build tools.
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    RustlsConfig::from_pem_file(cert_path, key_path).await
}

/// Resolve a `host:port` bind string into a concrete [`SocketAddr`].
pub async fn resolve_socket_addr(bind_addr: &str) -> io::Result<SocketAddr> {
    if let Ok(addr) = bind_addr.parse::<SocketAddr>() {
        return Ok(addr);
    }
    tokio::net::lookup_host(bind_addr)
        .await?
        .next()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "no socket address resolved"))
}
