# AI Portable Assistant (AIPA) Roadmap

This roadmap tracks current platform/agent support and upcoming milestones for **AI Portable Assistant (AIPA)**.

## Current Support (Available Today)

| Area | Supported | Notes |
| :--- | :--- | :--- |
| **Workstation Broker** | macOS, Windows, Linux (`apps/broker-rs`) | Native Rust binary, Tailscale Serve HTTPS, LAN TLS, `ntfy` Blind Push, local `whisper-cli` STT |
| **Mobile & Wearable** | Apple **iPhone**, **iPad**, **Apple Watch** | Target devices are selectable per workstation/profile during onboarding (`--devices iphone,watch`) |
| **Coding Agents** | **GitHub Copilot** (`vscode-aipa-bridge`), **Antigravity** | Guarded behind canonical `ALLOWED_WORKSPACES` and mobile `WAITING` approval gate |
| **Issue Trackers** | `local_markdown` (`ROADMAP.md`), `jira`, `notion` | `notion` is blocked automatically under `enterprise_safe` |

---

## Upcoming Milestones

### AIPA-01 — Android Client & Wear OS Companion (`planned`)
- Package `apps/mobile` for Android phones/tablets via Expo (`dev.aipa.assistant`).
- Add `ntfy` / Firebase background notification actions for quick approvals from Android lock screen.
- Add companion Wear OS quick voice capture and session status tile mirroring `AipaWatch`.

### AIPA-02 — OpenAI Codex CLI Provider (`planned`)
- Implement a dedicated `AgentProvider` adapter in `apps/broker-rs/src/providers/agent/` for OpenAI Codex CLI sessions.
- Expose live session listing, diff/command approval forwarding through the mobile `WAITING` gate, and quota/usage reporting.

### AIPA-03 — Claude Code Provider (`planned`)
- Implement a dedicated `AgentProvider` adapter in `apps/broker-rs/src/providers/agent/` for Anthropic Claude Code CLI sessions.
- Map tool/shell permission prompts cleanly into AIPA's mobile/Watch approval flow and redacted Blind Push alerts.

### AIPA-04 — Community Modular Extensions (`planned`)
- Reference templates for read-only CI/CD monitors, Linear tracker integration (`personal` / opted-in profiles), and Grafana/Prometheus alert forwarding.
