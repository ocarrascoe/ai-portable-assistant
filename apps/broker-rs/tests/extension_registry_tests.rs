use std::path::PathBuf;
use std::sync::Arc;

use axum::Json;
use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::routing::get;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tempfile::TempDir;
use tower::ServiceExt;

use aipa_broker::config::{BrokerConfig, SecurityProfile};
use aipa_broker::extensions::{ExtensionModule, default_extensions};
use aipa_broker::security::hash_token;
use aipa_broker::{AppState, build_router};

struct MockExtension {
    id: &'static str,
    enterprise_safe: bool,
}

impl ExtensionModule for MockExtension {
    fn id(&self) -> &'static str {
        self.id
    }

    fn allowed_in_enterprise_safe(&self) -> bool {
        self.enterprise_safe
    }

    fn router(&self, _state: Arc<AppState>) -> Router<Arc<AppState>> {
        let ext_id = self.id;
        Router::new().route(
            "/ping",
            get(move || async move { Json(json!({ "extension": ext_id, "ok": true })) }),
        )
    }
}

fn test_config(profile: SecurityProfile, workspace: PathBuf, raw_token: &str) -> BrokerConfig {
    BrokerConfig {
        profile,
        agent_provider: "copilot".to_string(),
        tracker_provider: "none".to_string(),
        allowed_workspaces: vec![workspace.clone()],
        bind_addr: "127.0.0.1:0".to_string(),
        token_hash: hash_token(raw_token),
        audit_log_path: workspace.join("audit.jsonl"),
        ..BrokerConfig::default()
    }
}

fn sample_extensions() -> Vec<Arc<dyn ExtensionModule>> {
    vec![
        Arc::new(MockExtension {
            id: "safe-ext",
            enterprise_safe: true,
        }),
        Arc::new(MockExtension {
            id: "personal-ext",
            enterprise_safe: false,
        }),
    ]
}

#[tokio::test]
async fn default_extensions_is_empty_and_capabilities_reports_empty_list() {
    assert!(default_extensions().is_empty());

    let workspace = TempDir::new().expect("create workspace tempdir");
    let token = "default-ext-token";
    let state = Arc::new(AppState::new(test_config(
        SecurityProfile::EnterpriseSafe,
        workspace.path().to_path_buf(),
        token,
    )));
    let app = build_router(state);

    let res = app
        .oneshot(
            Request::builder()
                .uri("/v1/capabilities")
                .header("X-Aipa-Token", token)
                .body(Body::empty())
                .expect("build capabilities request"),
        )
        .await
        .expect("capabilities response");
    assert_eq!(res.status(), StatusCode::OK);

    let bytes = res
        .into_body()
        .collect()
        .await
        .expect("collect body")
        .to_bytes();
    let cap: Value = serde_json::from_slice(&bytes).expect("parse capabilities json");
    assert_eq!(cap["extensions"], json!([]));
}

#[tokio::test]
async fn enterprise_safe_mounts_only_safe_extensions_behind_verify_token() {
    let workspace = TempDir::new().expect("create workspace tempdir");
    let token = "enterprise-ext-token";
    let state = Arc::new(
        AppState::new(test_config(
            SecurityProfile::EnterpriseSafe,
            workspace.path().to_path_buf(),
            token,
        ))
        .with_extra_extensions(sample_extensions()),
    );
    let app = build_router(state);

    // Capabilities lists only safe-ext
    let cap_res = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/v1/capabilities")
                .header("X-Aipa-Token", token)
                .body(Body::empty())
                .expect("build capabilities request"),
        )
        .await
        .expect("capabilities response");
    assert_eq!(cap_res.status(), StatusCode::OK);
    let cap_bytes = cap_res
        .into_body()
        .collect()
        .await
        .expect("collect capabilities body")
        .to_bytes();
    let cap_json: Value = serde_json::from_slice(&cap_bytes).expect("parse capabilities json");
    assert_eq!(cap_json["extensions"], json!(["safe-ext"]));

    // /v1/ext/safe-ext/ping without token -> 401
    let unauth_safe = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/v1/ext/safe-ext/ping")
                .body(Body::empty())
                .expect("build unauth safe request"),
        )
        .await
        .expect("unauth safe response");
    assert_eq!(unauth_safe.status(), StatusCode::UNAUTHORIZED);

    // /v1/ext/safe-ext/ping with token -> 200
    let ok_safe = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/v1/ext/safe-ext/ping")
                .header("X-Aipa-Token", token)
                .body(Body::empty())
                .expect("build valid safe request"),
        )
        .await
        .expect("valid safe response");
    assert_eq!(ok_safe.status(), StatusCode::OK);
    let ok_bytes = ok_safe
        .into_body()
        .collect()
        .await
        .expect("collect safe body")
        .to_bytes();
    let ok_json: Value = serde_json::from_slice(&ok_bytes).expect("parse safe json");
    assert_eq!(ok_json["extension"], "safe-ext");
    assert_eq!(ok_json["ok"], true);

    // /v1/ext/personal-ext/ping with token -> 404 (never mounted under enterprise_safe)
    let denied_personal = app
        .oneshot(
            Request::builder()
                .uri("/v1/ext/personal-ext/ping")
                .header("X-Aipa-Token", token)
                .body(Body::empty())
                .expect("build personal request"),
        )
        .await
        .expect("personal response");
    assert_eq!(denied_personal.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn personal_profile_mounts_all_extensions_behind_verify_token() {
    let workspace = TempDir::new().expect("create workspace tempdir");
    let token = "personal-ext-token";
    let state = Arc::new(
        AppState::new(test_config(
            SecurityProfile::Personal,
            workspace.path().to_path_buf(),
            token,
        ))
        .with_extra_extensions(sample_extensions()),
    );
    let app = build_router(state);

    // Capabilities lists both extensions
    let cap_res = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/v1/capabilities")
                .header("X-Aipa-Token", token)
                .body(Body::empty())
                .expect("build capabilities request"),
        )
        .await
        .expect("capabilities response");
    assert_eq!(cap_res.status(), StatusCode::OK);
    let cap_bytes = cap_res
        .into_body()
        .collect()
        .await
        .expect("collect capabilities body")
        .to_bytes();
    let cap_json: Value = serde_json::from_slice(&cap_bytes).expect("parse capabilities json");
    assert_eq!(cap_json["extensions"], json!(["safe-ext", "personal-ext"]));

    // Unauthenticated personal-ext -> 401
    let unauth_personal = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/v1/ext/personal-ext/ping")
                .body(Body::empty())
                .expect("build unauth personal request"),
        )
        .await
        .expect("unauth personal response");
    assert_eq!(unauth_personal.status(), StatusCode::UNAUTHORIZED);

    // Authenticated safe-ext and personal-ext -> 200
    for ext_id in ["safe-ext", "personal-ext"] {
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!("/v1/ext/{ext_id}/ping"))
                    .header("X-Aipa-Token", token)
                    .body(Body::empty())
                    .expect("build ext request"),
            )
            .await
            .expect("ext response");
        assert_eq!(res.status(), StatusCode::OK, "expected 200 for {ext_id}");
        let bytes = res
            .into_body()
            .collect()
            .await
            .expect("collect ext body")
            .to_bytes();
        let json_body: Value = serde_json::from_slice(&bytes).expect("parse ext json");
        assert_eq!(json_body["extension"], ext_id);
        assert_eq!(json_body["ok"], true);
    }
}
