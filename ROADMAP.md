# AI Portable Assistant (AIPA) Roadmap

This roadmap tracks current platform/agent support and upcoming milestones for **AI Portable Assistant (AIPA)**.

## Current Support (Available Today)

| Area | Supported | Notes |
| :--- | :--- | :--- |
| **Workstation Broker** | macOS, Windows, Linux (`apps/broker-rs`) | Native Rust binary, Tailscale Serve HTTPS, LAN TLS, `ntfy` Blind Push, local `whisper-cli` STT |
| **Mobile & Wearable** | Apple **iPhone**, **iPad**, **Apple Watch** | Target devices are selectable per workstation/profile during onboarding (`--devices iphone,watch`) |
| **Coding Agents** | **GitHub Copilot** (`vscode-aipa-bridge`), **Antigravity**, **Claude Code** (`claude`), **OpenAI Codex** (`codex`), **Custom CLI** (`custom`) | Guarded behind canonical `ALLOWED_WORKSPACES`, per-agent `agent_workspaces`, and mobile `WAITING` approval gate |
| **Issue Trackers** | `local_markdown` (`ROADMAP.md`), `jira`, `notion` | `notion` is blocked automatically under `enterprise_safe` |

---

## Upcoming Milestones

### AIPA-01 — Android Client & Wear OS Companion (`planned`)
- Package `apps/mobile` for Android phones/tablets via Expo (`dev.aipa.assistant`).
- Add `ntfy` / Firebase background notification actions for quick approvals from Android lock screen.
- Add companion Wear OS quick voice capture and session status tile mirroring `AipaWatch`.

### AIPA-02 — OpenAI Codex CLI Provider (`implemented`)
- Added safe local `CliAgentProvider` adapter (`apps/broker-rs/src/providers/agent/cli_agent.rs`) for `codex exec` with canonical workspace confinement and zero shell invocation.
- Configurable via `AIPA_CODEX_BIN` and selectable in mobile onboarding and multi-agent `AgentRouter`.

### AIPA-03 — Claude Code Provider (`implemented`)
- Added safe local `CliAgentProvider` adapter (`apps/broker-rs/src/providers/agent/cli_agent.rs`) for `claude -p` (plus `custom` via `AIPA_CUSTOM_AGENT_BIN`).
- Configurable alongside `copilot`, `antigravity`, and `codex` with per-agent `agent_workspaces` isolation.

### AIPA-04 — Community Modular Extensions (`planned`)
- Reference templates for read-only CI/CD monitors, Linear tracker integration (`personal` / opted-in profiles), and Grafana/Prometheus alert forwarding.

### AIPA-05 — Corporate Zero-Trust Security Hardening (`in_progress`)
- Support **GitHub Copilot** and **Antigravity** side by side with strict per-agent `allowed_workspaces` isolation.
- Enforce default-deny Seatbelt read policy on macOS, fail-closed execution when no OS sandbox is available, and application-scoped VS Code settings.
- Require hardware/biometric-gated Ed25519 approval proofs with one-time pairing codes and immutable device keys before executing remote actions.
- Completed IT security review checklist in [docs/IT_SECURITY_CHECKLIST.md](./docs/IT_SECURITY_CHECKLIST.md) (network topology, TLS, Ed25519 approval proofs, remote command policy) ready for corporate sign-off.

### AIPA-06 — End-to-End Performance Optimization (`planned`)
- **Rust broker (`apps/broker-rs`)**: profile watcher polling, pool HTTP clients, optimize incremental transcript paging, and reduce SSE event churn.
- **React Native (`apps/mobile`)**: reduce re-renders in session/galaxy views, virtualize long message/session lists, trim bundle weight, and speed up hydration.
- **Native Apple targets (`AipaWatch`, `WatchBridge`)**: shrink WatchConnectivity payloads, tighten background refresh, and keep automated 7-day re-signing reliable.

### AIPA-07 — Antigravity Helium Support & Token Eval Harness (`in_progress`)
- Support **Gemini Helium** (`MODEL_PLACEHOLDER_M556`) alongside Hydrogen, Neon, Carbon, Orchestrator, and Claude 5.5 in broker and mobile selectors.
- Add a repeatable local `evals/` suite (pass@1, token usage, tool-call count) to compare Helium vs Hydrogen and lean vs full skill sets.

### AIPA-08 — Private Companion Fork Alignment (`in_progress`)
- Stabilize `ai-portable-assistant` as the clean, generic, enterprise-safe upstream base (`dev.aipa.assistant`).
- Keep personal or company-specific customizations layered cleanly in downstream private forks with feature parity (models, security, performance).
