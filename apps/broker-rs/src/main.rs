use std::env;
use std::process;
use std::sync::Arc;
use std::time::Duration;

use tokio::net::TcpListener;
use tokio::sync::watch;
use tracing::{error, info, warn};
use tracing_subscriber::EnvFilter;

use aipa_broker::config::BrokerConfig;
use aipa_broker::setup_wizard::run_setup_cli;
use aipa_broker::watcher::{DEFAULT_WATCHER_INTERVAL, run_watcher};
use aipa_broker::{AppState, build_router, build_rustls_config, resolve_socket_addr};

#[tokio::main]
async fn main() {
    let args: Vec<String> = env::args().collect();

    match args.get(1).map(String::as_str) {
        Some("setup") => {
            if let Err(err) = run_setup_cli(&args[2..]) {
                eprintln!("setup failed: {err}");
                process::exit(1);
            }
            return;
        }
        Some("revoke-device") => {
            let Some(device_id) = args.get(2).map(String::as_str) else {
                eprintln!("usage: aipa-broker revoke-device <device_id>");
                process::exit(1);
            };
            let config = match BrokerConfig::load_default() {
                Ok(cfg) => cfg,
                Err(err) => {
                    eprintln!("configuration error: {err}");
                    process::exit(1);
                }
            };
            let state_dir = config.broker_state_dir();
            let _state_lock = match aipa_broker::approval_auth::lock_broker_state(state_dir) {
                Ok(lock) => lock,
                Err(err) => {
                    eprintln!(
                        "cannot revoke while broker state is in use; stop the broker first: {err}"
                    );
                    process::exit(1);
                }
            };
            match aipa_broker::approval_auth::revoke_device_on_disk(state_dir, device_id) {
                Ok(true) => println!(
                    "revoked approval key for '{device_id}'; rotate the shared API token if it may be compromised"
                ),
                Ok(false) => {
                    eprintln!("device '{device_id}' not found");
                    process::exit(1);
                }
                Err(err) => {
                    eprintln!("failed to revoke device: {err}");
                    process::exit(1);
                }
            }
            return;
        }
        Some("--help" | "-h" | "help") => {
            print_usage();
            return;
        }
        None | Some("serve") => {}
        Some(unknown) => {
            eprintln!("unknown subcommand '{unknown}'");
            print_usage();
            process::exit(1);
        }
    }

    run_server().await;
}

async fn run_server() {
    init_tracing();

    let config = match BrokerConfig::load_default() {
        Ok(cfg) => cfg,
        Err(err) => {
            error!("configuration error: {err}");
            process::exit(1);
        }
    };

    if let Err(err) = config.validate_transport_security() {
        error!("transport security validation failed: {err}");
        process::exit(1);
    }

    if let Err(err) = config.validate_agents() {
        error!("agent configuration error: {err}");
        process::exit(1);
    }

    let state_dir = config.broker_state_dir();
    let _state_lock = match aipa_broker::approval_auth::lock_broker_state(state_dir) {
        Ok(lock) => lock,
        Err(err) => {
            error!("cannot start broker: state directory is in use or unavailable: {err}");
            process::exit(1);
        }
    };

    if config.token_hash.is_empty() {
        warn!("token_hash is empty; all authenticated endpoints will reject requests");
    }

    let bind_addr = config.bind_addr.clone();
    let profile = config.profile.as_str();
    let agent = config.enabled_agent_ids().join(",");
    let tracker = config.tracker_provider.clone();
    let tls_paths = config
        .tls_cert_path
        .clone()
        .zip(config.tls_key_path.clone());
    let state = Arc::new(AppState::new(config));
    let app = build_router(state.clone());

    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    let watcher_handle = tokio::spawn(run_watcher(state, DEFAULT_WATCHER_INTERVAL, shutdown_rx));

    if let Some((cert_path, key_path)) = tls_paths {
        let tls_config = match build_rustls_config(&cert_path, &key_path).await {
            Ok(cfg) => cfg,
            Err(err) => {
                error!("failed to load TLS cert/key: {err}");
                let _ = shutdown_tx.send(true);
                let _ = watcher_handle.await;
                process::exit(1);
            }
        };
        let socket_addr = match resolve_socket_addr(&bind_addr).await {
            Ok(addr) => addr,
            Err(err) => {
                error!("failed to resolve bind address {bind_addr}: {err}");
                let _ = shutdown_tx.send(true);
                let _ = watcher_handle.await;
                process::exit(1);
            }
        };

        let handle = axum_server::Handle::new();
        let shutdown_handle = handle.clone();
        let tls_shutdown_tx = shutdown_tx.clone();
        tokio::spawn(async move {
            shutdown_signal().await;
            let _ = tls_shutdown_tx.send(true);
            shutdown_handle.graceful_shutdown(Some(Duration::from_secs(10)));
        });

        info!(
            "aipa-broker listening with TLS (https) on {bind_addr} (profile={profile}, agent={agent}, tracker={tracker})"
        );

        let serve_res = axum_server::bind_rustls(socket_addr, tls_config)
            .handle(handle)
            .serve(app.into_make_service())
            .await;
        let _ = shutdown_tx.send(true);
        let _ = watcher_handle.await;
        if let Err(err) = serve_res {
            error!("TLS server error: {err}");
            process::exit(1);
        }
        return;
    }

    let listener = match TcpListener::bind(&bind_addr).await {
        Ok(listener) => listener,
        Err(err) => {
            error!("failed to bind {bind_addr}: {err}");
            let _ = shutdown_tx.send(true);
            let _ = watcher_handle.await;
            process::exit(1);
        }
    };

    info!(
        "aipa-broker listening on {bind_addr} (profile={profile}, agent={agent}, tracker={tracker})"
    );

    let serve_shutdown_tx = shutdown_tx.clone();
    let serve_res = axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            shutdown_signal().await;
            let _ = serve_shutdown_tx.send(true);
        })
        .await;
    let _ = shutdown_tx.send(true);
    let _ = watcher_handle.await;

    if let Err(err) = serve_res {
        error!("server error: {err}");
        process::exit(1);
    }
}

fn print_usage() {
    println!("aipa-broker - Enterprise-safe companion broker");
    println!("Usage:");
    println!("  aipa-broker [serve]              Start the HTTP/SSE broker daemon");
    println!("  aipa-broker setup [OPTIONS]      Run deterministic zero-agent setup wizard");
    println!("  aipa-broker revoke-device <id>   Revoke a paired device Ed25519 approval key");
    println!("  aipa-broker --help               Show this help message");
}

fn init_tracing() {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    tracing_subscriber::fmt().with_env_filter(filter).init();
}

async fn shutdown_signal() {
    if let Err(err) = tokio::signal::ctrl_c().await {
        warn!("failed to install ctrl_c handler: {err}");
    }
}
