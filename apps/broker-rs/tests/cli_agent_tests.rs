use std::fs;
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
#[cfg(not(unix))]
use std::path::PathBuf;

use aipa_broker::config::{KNOWN_AGENTS, normalize_agent_id};
use aipa_broker::providers::agent::cli_agent::CliAgentProvider;
use aipa_broker::providers::agent::{AgentProvider, CreateSessionRequest};
use tempfile::TempDir;

#[test]
fn config_normalizes_all_known_agent_aliases() {
    assert_eq!(KNOWN_AGENTS.len(), 5);
    assert_eq!(normalize_agent_id("claude-code"), Some("claude"));
    assert_eq!(normalize_agent_id("openai-codex"), Some("codex"));
    assert_eq!(normalize_agent_id("other"), Some("custom"));
    assert_eq!(normalize_agent_id("github-copilot"), Some("copilot"));
    assert_eq!(normalize_agent_id("antigravity"), Some("antigravity"));
    assert_eq!(normalize_agent_id("unknown-agent"), None);
}

#[tokio::test]
async fn cli_provider_confines_workspace_and_runs_without_shell() {
    let allowed = TempDir::new().expect("allowed dir");
    let outside = TempDir::new().expect("outside dir");

    #[cfg(unix)]
    let script_path = {
        let p = allowed.path().join("mock-agent.sh");
        fs::write(&p, "#!/bin/sh\necho \"mock-reply:$1:$2\"\n").expect("write mock script");
        fs::set_permissions(&p, fs::Permissions::from_mode(0o755)).expect("chmod mock script");
        p
    };
    #[cfg(not(unix))]
    let script_path = PathBuf::from("echo");

    let provider = CliAgentProvider::new(
        "claude",
        script_path,
        vec!["-p".to_string()],
        vec![allowed.path().to_path_buf()],
    );

    assert!(provider.health_check().await.expect("health check"));

    // Outside workspace must be rejected
    let denied = provider
        .create_session(CreateSessionRequest {
            workspace: outside.path().to_path_buf(),
            title: Some("Escape".to_string()),
            initial_prompt: None,
            model: None,
        })
        .await;
    assert!(denied.is_err());

    // Inside workspace succeeds and preserves transcript
    let session = provider
        .create_session(CreateSessionRequest {
            workspace: allowed.path().to_path_buf(),
            title: Some("Safe".to_string()),
            initial_prompt: None,
            model: None,
        })
        .await
        .expect("create session");

    #[cfg(unix)]
    {
        let res = provider
            .send_message(&session.id, "hello world".to_string())
            .await
            .expect("send message");
        assert_eq!(res.reply.as_deref(), Some("mock-reply:-p:hello world"));
        let transcript = provider
            .get_transcript(&session.id, None)
            .await
            .expect("transcript");
        assert_eq!(transcript.len(), 2);
    }
}
