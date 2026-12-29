# Agent Providers, Onboarding & Anchor Routing Guide

This guide is the entry point for both developers and AI coding agents extending **AI Portable Assistant (`AIPA`)** with multiple coding-agent controllers (`antigravity`, `copilot`, `claude`, `codex`, or custom providers).

## 1. Architecture Overview (Separated Provider Slots)

AIPA decouples the broker and mobile app from any single AI backend through two primitives in `apps/broker-rs/src/providers/agent/`:

- **`AgentProvider` trait** (`mod.rs`): uniform contract for `health_check`, `list_sessions`, `create_session`, `get_transcript`, `send_message`, `stop_session`, `respond_interaction`, `update_annotations`, `fork_session`, and `get_quota`.
- **`AgentRouter`** (`router.rs`): runs multiple enabled providers side by side (for example `copilot` for corporate repos and `antigravity` for personal repos).
  - The first provider in `enabled_agents` (`agent_provider`) is the default for new sessions.
  - Every existing session is routed strictly to the provider that owns its `session_id`.
  - Per-agent workspace isolation is enforced via `agent_workspaces` (`AIPA_AGENT_WORKSPACES_<PROVIDER>`), where each root must sit inside `allowed_workspaces`.

### Provider Status Matrix

| Provider ID | Status | Transport / Credential Model | Workspace Confinement |
| :--- | :--- | :--- | :--- |
| `copilot` | Available | Loopback `vscode-aipa-bridge` (`127.0.0.1`), `X-Bridge-Secret` in VS Code SecretStorage; Copilot OAuth stays in VS Code | `allowed_workspaces` + `agent_workspaces.copilot` + Seatbelt sandbox + `requireLocalConfirmation` |
| `antigravity` | Available | Local daemon discovery (`hub_*.json`) + `x-codeium-csrf-token` | `allowed_workspaces` + `agent_workspaces.antigravity` |
| `claude` | Planned (`AIPA-03`) | Local Claude Code CLI adapter (no cloud key export to mobile) | Must enforce `allowed_workspaces` + `WAITING` approval gate |
| `codex` | Planned (`AIPA-02`) | Local OpenAI Codex CLI adapter (no cloud key export to mobile) | Must enforce `allowed_workspaces` + `WAITING` approval gate |
| Custom / Other | Extension | Implement `AgentProvider` and register in `KNOWN_AGENTS` | Must enforce all `enterprise_safe` invariants below |

### Experimental Copilot Agent Host integration

On Unix, `copilot_agent_host = true` in the broker's TOML opts into an experimental Agent Host
integration instead of the Copilot bridge. It lists Copilot CLI chats whose reported workspace roots
are all permitted, and reads user messages, Markdown responses (including the running turn) and
queued messages. By default it is read-only.

`copilot_agent_host_send = true` additionally allows sending messages to those chats and stopping
their running turn. A message sent while a turn is running is queued. A send is reported as done only
after the host echoes the action back. Before sending, the broker checks the chat's approval
configuration: unless it positively reports the default approval mode (no auto-approve, assisted,
autopilot, sandbox auto-approval or allow-listed permissions), the send is refused with HTTP 409 until
the request sets `confirm_unattended`. The iOS app asks for confirmation and device owner
authentication (Face ID or passcode) first; the Watch app cannot send to such chats.

Approvals, new chats, model changes, pinning and archiving stay in VS Code. Session lists can include
historical sessions and transcript snapshots may not contain the complete history. Both features are
off by default and have not been validated as an enterprise deployment.

The local Agent Host token grants broader access than this integration uses. It stays on the Mac; the
workspace filter is not process isolation, and a conversation can contain material from earlier
workspaces or attachments. Use only with appropriate company approval and explicitly approved data.
Existing Copilot settings, including history synchronization, still apply.

## 2. Onboarding & Zero-to-Custom Bootstrap Flow

The onboarding goal is minimal user friction followed by agent-driven self-customization:

1. **Choose Profile**: `enterprise_safe` (strict corporate defaults) or `personal`.
2. **Choose Provider(s)**: select default provider (`copilot`, `antigravity`, and future `claude` / `codex` / custom) and optionally enable more than one side by side.
3. **Minimal Credential / Connection Setup**:
   - **Antigravity**: run `aipa-broker setup --agent antigravity`, confirm `daemon/hub_*.json` is detected on the host (or set `AIPA_ANTIGRAVITY_DAEMON_DIR` / `AIPA_ANTIGRAVITY_LS_ADDR` + `AIPA_ANTIGRAVITY_CSRF_TOKEN`), pair the phone with the one-time `pair_code`, and open the anchor conversation.
   - **GitHub Copilot**: run `aipa-broker setup --agent copilot`, store the bridge secret in VS Code via `AIPA Bridge: Set Secret (Keychain)`, keep `aipaBridge.allowCommandExecution` set to `false` unless explicitly approved by IT, and keep `aipaBridge.requireLocalConfirmation` set to `true`.
   - **Future Providers (`claude`, `codex`, custom)**: prompt the user only for the minimal local binary path or environment token required on the host; never transmit provider API keys to the mobile app.
4. **Handoff to Anchor Conversation**:
   - Once paired, the user selects an existing session or creates a new **anchor conversation** (default target for quick sends/voice).
   - From that anchor conversation, the user can name their assistant and ask the agent to generate new backend modules (`ExtensionModule` in `apps/broker-rs/src/extensions/`) and mobile views (`apps/mobile/src/extensions/`), following [BUILD_YOUR_ASSISTANT.md](./BUILD_YOUR_ASSISTANT.md).
5. **Switching Conversations & Providers**:
   - The anchor conversation is only the *default* target. Users can always open any other conversation from the sessions list or pick a different enabled provider when creating a new chat (`agentChoice.ts` + `ConversationsModal.tsx`).

## 3. Contract for Adding a New Provider (`claude`, `codex`, or custom)

Agents implementing a new provider must follow these steps in order:

1. **Config & Normalization** (`apps/broker-rs/src/config.rs`):
   - Add the lowercase provider ID to `KNOWN_AGENTS` and `normalize_agent_id`.
   - Read optional provider-specific host settings from env/TOML only (never commit secrets).
2. **Adapter Implementation** (`apps/broker-rs/src/providers/agent/<provider>.rs`):
   - Implement `AgentProvider`.
   - Resolve every workspace and file path through `resolve_safe_workspace`.
   - Pause every proposed shell command or file edit in `SessionStatus::Waiting` as a `PendingInteraction` so the broker issues an Ed25519 challenge (`approval_nonce`, `approval_expires_at`, `action_sha256`).
   - Do not expose secrets, raw tokens, or unredacted prompts in push notifications under `enterprise_safe`.
3. **Router Registration** (`apps/broker-rs/src/lib.rs` / `providers/agent/mod.rs`):
   - Wire the new adapter into `AgentRouter` construction respecting `enabled_agents` and `agent_workspaces`.
4. **Setup Wizard & Docs** (`apps/broker-rs/src/setup_wizard.rs`, `docs/ONBOARDING.md`):
   - Add minimal tool detection (binary present in `PATH`) and clear setup prompts for the user.
5. **Mobile Support** (`apps/mobile/src/api/aipaClient.ts`, `OnboardingWizardModal.tsx`, `agentChoice.ts`):
   - Extend `AgentProviderSchema` and onboarding provider pills so users can select it alongside existing providers.
   - Keep UI clean (zero emojis) and preserve biometric + Ed25519 signing on all approvals.
6. **Verification**:
   - Add integration tests in `apps/broker-rs/tests/` verifying workspace confinement (`403`), `WAITING` approval gating, and `AgentRouter` multi-agent routing.
   - Run `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test -q`, and mobile `npx tsc --noEmit && npx vitest run`.

## 4. Non-Negotiable Corporate Security Rules

Regardless of which provider is active (`copilot`, `antigravity`, `claude`, `codex`, or custom):

- **Least Privilege per Provider**: bind each provider to its own `agent_workspaces` subset inside `allowed_workspaces`.
- **Independent Approval Proof**: `approved: true` on `POST /v1/agents/sessions/{id}/interactions/respond` requires a valid Ed25519 signature from a device enrolled via a one-time `pairing_code` (never bearer token alone).
- **Local Confirmation & Sandbox**: keep OS-level sandboxing enabled (Seatbelt default-deny on macOS, fail-closed without OS sandbox) and `aipaBridge.requireLocalConfirmation: true` on corporate workstations.
- **No Secret Leakage**: provider credentials live only on the host (Keychain / `0600` `.env`). Never send them to mobile clients, QR URIs, logs, or external push providers.
- **Blind Push in `enterprise_safe`**: external alerts carry only generic status text, never code, paths, repo names, or prompts.
