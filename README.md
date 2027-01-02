# AI Portable Assistant (AIPA)

Minimal, security-minded mobile and wearable command center for local coding agents: a Rust broker (`apps/broker-rs`), a loopback VS Code Copilot bridge (`extensions/vscode-aipa-bridge`), a native Swift 6 / SwiftUI Apple client (`apps/apple/`), and a maintenance Expo/React Native client (`apps/mobile/`).

> **Why AIPA?** Connect directly to the coding agents you already subscribe to and know (**Antigravity**, **GitHub Copilot**, **Claude Code**, **Codex**, or custom) using your own machine with minimal overhead — and turn your phone into the bridge for software built **specifically for you**.
>
> Tired of bloated apps that do too much, or tools that almost fit your workflow? Stuck in corporate **Jira**, or wishing **Notion** worked your way? **Build your own tracker, your own workspace, or fork an open-source app** (like a fitness tracker) and wire it right in as a module. Keep only what matters to you, change anything you dislike, and iterate constantly. Not every piece of software needs to be shared — sometimes a tool made just for you is the point.

![Example of a customized personal fork built on top of AIPA](docs/images/modules-example.jpg)
*Example of a customized fork built on the minimal AIPA base — the base ships with no pre-installed extension modules so you decide what to build.*

> **Disclaimer & Liability**: Provided **"AS IS"**, without warranty. AIPA includes best-effort security safeguards for the documented workflows, **not** security guarantees. The author assumes **no liability** for data leaks, misconfigurations, or incidents in personal or organizational use; final review, authorization, and responsibility rest solely with the user.

---

## Universal Bootstrap Prompt (Any AI Agent)

Clone this repo, open it in **Antigravity**, **GitHub Copilot** (Agent mode), **Claude Code**, **OpenAI Codex**, or your own agent, and paste:

```text
Read docs/AGENTS_PROVIDERS.md, docs/BUILD_YOUR_ASSISTANT.md, docs/SECURITY.md, and docs/IT_SECURITY_CHECKLIST.md before making changes.
I want to use this repository as a clean starting base to build my own AI Portable Assistant (AIPA).

Before editing or committing anything, ask me briefly:
1. Assistant name and repo strategy: "fork-branch" (keep upstream read-only to pull updates) or "detach" (separate private repo).
2. AI provider(s) to connect (antigravity, copilot, claude, codex, or custom), Apple devices (iphone, ipad, watch), and tracker(s) (local_markdown, jira, notion, or a combination).
3. Desired notification/security posture (standard or stricter `enterprise_safe` defaults with redacted pushes and biometric approvals). Note: both are best-effort controls; I remain responsible for compliance and security.

With my answers:
- Separate the repo first with scripts/aipa-detach-repo.sh (and set `git remote set-url --push upstream no_push` if keeping upstream).
- Configure the host securely (secrets only in Keychain / VS Code SecretStorage / `.env` 0600, Tailscale Serve HTTPS, one-time `pairing_code`, and canonical `allowed_workspaces`).
- Tell me only the minimum manual steps I must install, sign in to, or confirm.
- Verify `/health`, `/v1/capabilities`, and pairing, then help me pick or create my anchor conversation to keep customizing from there.
```

---

## Prerequisites & What's Included

> **Always-on host**: Because `aipa-broker` runs locally on your computer (no third-party relay for your code), **that computer must stay powered on** while using the mobile app. **Tailscale** provides private HTTPS, and **ntfy** delivers push alerts.

| Prerequisite | macOS | Windows | Purpose |
| :--- | :--- | :--- | :--- |
| **Rust (`cargo`)** | `rustup` | `winget install Rustlang.Rustup` | Builds `aipa-broker` |
| **Node.js + `pnpm`** | `brew install node pnpm` | `winget install OpenJS.NodeJS.LTS` | Builds `vscode-aipa-bridge` |
| **Tailscale** | `brew install --cask tailscale` | `winget install Tailscale.Tailscale` | Private HTTPS (`tailscale serve`) |
| **ntfy** | App Store / Google Play | App Store / Google Play | Push notifications |
| **Whisper + FFmpeg** *(optional)* | `brew install whisper-cpp ffmpeg` | `winget install Gyan.FFmpeg` | Offline voice STT |

**Included out of the box in `apps/apple/` (Swift 6 / SwiftUI)**:
- Native **SF Symbols** icons, 4 ambient wallpapers (auto hour/weather), Markdown renderer with code copy.
- **Notifications & badges**: broker-synced unread chats, **Chats** tab badge, **Home** anchor badge, and iOS app icon badge.
- **Morning Briefing** (`MorningBriefingView`) with voice summary across projects.
- **Face ID / passcode gate** (`BiometricGateView`) for private modules.
- **Projects**: grouped cards, iPad Kanban, full-swipe dispatch to chat, custom prompt notes, and live working spinner.
- **Long voice capture**: screen-awake recording, 90s chunked transcription, and retry storage.

---

## Quick Setup (Manual)

### macOS & Linux

```bash
./scripts/aipa-setup.sh --check
tailscale serve --bg http://127.0.0.1:8765
./scripts/aipa-setup.sh --non-interactive \
  --profile enterprise_safe \
  --agent copilot \
  --tracker local_markdown \
  --workspace "$PWD" \
  --network-mode tailscale \
  --public-host "$(tailscale status --json | python3 -c 'import sys,json; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')" \
  --ntfy-auto
./scripts/aipa-setup.sh --install-bridge
./scripts/aipa-setup.sh --install-service
```

### Windows (PowerShell)

```powershell
powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 -Check
tailscale serve --bg http://127.0.0.1:8765
$tsHost = ((tailscale status --json | ConvertFrom-Json).Self.DNSName).TrimEnd('.')
powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 --non-interactive `
  --profile enterprise_safe --agent copilot --tracker local_markdown `
  --workspace "$PWD" --network-mode tailscale --public-host "$tsHost" --ntfy-auto
powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 -InstallBridge
powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 -InstallService
```

After installing the bridge, run **`Developer: Reload Window`** in VS Code once.

---

## Profiles & Pairing

Both **personal** and **organizational (`enterprise_safe`)** setups are flexible starting presets — **not** hard walls. Use whichever agent(s) and tracker(s) (`local_markdown`, `jira`, `notion`) fit your workflow; `enterprise_safe` simply defaults to stricter safeguards (redacted Blind Push, required approval gates, restricted CLI adapters). These are **application-level best-effort controls**, not OS isolation — use separate OS accounts/machines when strict separation is required.

1. Subscribe to your `aipa-...` topic in the **ntfy** mobile app.
2. Open **AIPA** on iPhone/iPad, paste the `aipa://pair?...` URI, name your assistant, pick a theme, verify connection, and select your anchor chat.

---

## Documentation

- [ROADMAP.md](ROADMAP.md) — Current support and upcoming milestones
- [AGENTS.md](AGENTS.md) — Modularity, Zero-Emoji policy, and conventions
- [docs/ONBOARDING.md](docs/ONBOARDING.md) — Setup flags, `.env` reference, and troubleshooting
- [docs/FAQ.md](docs/FAQ.md) — Common issues, power/keep-awake commands, signing renewal, and quick checks
- [docs/COPILOT_BRIDGE.md](docs/COPILOT_BRIDGE.md) — VS Code Copilot Bridge guide
- [docs/BUILD_YOUR_ASSISTANT.md](docs/BUILD_YOUR_ASSISTANT.md) — Modular extensions and public vs private forks
- [docs/PERSISTENCE_ARCHITECTURE.md](docs/PERSISTENCE_ARCHITECTURE.md) — Optional persistence tiers (client cache, local files, Postgres) and offline sync patterns
- [docs/OPEN_SOURCE_IDEAS.md](docs/OPEN_SOURCE_IDEAS.md) — Curated open-source apps to integrate or adapt as modules
- [docs/SECURITY.md](docs/SECURITY.md) — Best-effort security safeguards and threat model
- [docs/IT_SECURITY_CHECKLIST.md](docs/IT_SECURITY_CHECKLIST.md) — Organizational review checklist

---

## License

Licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** — see [LICENSE](LICENSE).

Any distributed or network-hosted derivative work must remain open source under the same license. Personal, non-distributed forks for your own devices remain unaffected.
