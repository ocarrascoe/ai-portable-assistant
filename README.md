# AI Portable Assistant (AIPA)

Portable mobile and wearable command center for local coding agents, built with a security-first Rust broker (`apps/broker-rs`), a loopback-only VS Code Language Model bridge (`extensions/vscode-aipa-bridge`), a native Swift 6 / SwiftUI Apple client (`apps/apple/`), and a maintenance Expo/React Native client (`apps/mobile/`).

> **The idea behind AIPA**: It is **not** just a way to chat with an agent from your phone — it is a **minimal, simple starting base designed to build itself**. Once paired, you talk to your own agent from the app (or desktop) to modify **anything** (themes, layout, modules, workflows, integrations) and evolve the assistant into whatever you need.

![Example of a customized personal fork built on top of AIPA](docs/images/modules-example.jpg)
*Example of a customized fork built on top of the minimal AIPA base — the base ships empty so you decide what to add.*

> **Disclaimer & Liability**: This project is provided **"AS IS"**, without warranty of any kind. While reasonable best-effort security safeguards are included for the documented workflows, the author is **not responsible** for how you modify or deploy it, nor for any data exposure, misconfiguration, or compliance/security incidents in personal or organizational environments. Final security review, authorization, and responsibility rest solely with the user.

### Current Support Scope

- **Client devices (currently supported)**: **Apple iPhone**, **iPad**, and **Apple Watch** (selectable per workstation/profile during onboarding — e.g. pick `iPhone + Apple Watch` only on a corporate Mac with no iPad, using `bash scripts/deploy_apple_devices.sh --devices iphone,watch`).
- **Coding agents**: **GitHub Copilot** (via VS Code bridge) and **Antigravity** (local daemon) for full `enterprise_safe` / `personal` workflows; **Claude Code** (`claude`), **OpenAI Codex** (`codex`), and **Custom CLI** (`custom`) via local CLI adapter (`personal` profile; see [docs/AGENTS_PROVIDERS.md](docs/AGENTS_PROVIDERS.md)).
- **On the roadmap** ([ROADMAP.md](ROADMAP.md)): **Android & Wear OS**.

---

## Universal Bootstrap Prompt (Works With Any AI Agent)

Clone this repo, open it in **Antigravity**, **GitHub Copilot** (Agent mode), **Claude Code**, **OpenAI Codex**, or your own AI agent, and paste this single prompt to safely separate your own assistant repo, configure your host, and launch your anchor conversation:

```text
Read docs/AGENTS_PROVIDERS.md, docs/BUILD_YOUR_ASSISTANT.md, docs/SECURITY.md, and docs/IT_SECURITY_CHECKLIST.md before making any changes.
I want to use this repository as a clean starting base to build and configure my own assistant with AI Portable Assistant (AIPA).

Before editing or committing anything, ask me only these brief questions:
1. Assistant name and repository strategy:
   - "fork-branch" (keep upstream to pull AIPA improvements while blocking pushes to upstream), or
   - "detach" (separate into my own private repository with clean history).
2. Security profile and environment: "enterprise_safe" (work), "personal", or both side by side with isolated profiles in the same app.
3. AI provider(s) to connect (antigravity, copilot, claude, codex, or custom), Apple devices to target (iphone, ipad, watch), and tracker preference (local_markdown, jira, or notion for personal only).

With my answers:
- First separate the repository using scripts/aipa-detach-repo.sh (and if an "upstream" remote remains, run `git remote set-url --push upstream no_push` so private changes are never pushed to the public template).
- Configure the host securely (secrets only in Keychain / VS Code SecretStorage / `.env` 0600, `allowCommandExecution: false` and `requireLocalConfirmation: true` in the VS Code Bridge, Tailscale Serve HTTPS, one-time `pairing_code`, and disjoint `allowed_workspaces` / `agent_workspaces` when running multiple agents).
- Tell me only the minimum manual steps I must install, sign in to, or confirm (never expose credentials in mobile code or QR codes).
- Verify `/health`, `/v1/capabilities`, and pairing, then help me choose or create my anchor conversation so I can keep evolving modules and customizations from there.
```

---

## Quick Start With GitHub Copilot (Workstations — `enterprise_safe`)

If you only want to connect a corporate workstation to the existing template without customizing code yet, open this folder in **VS Code** -> **GitHub Copilot Chat** (Agent mode) and paste:

```text
Read .github/copilot-instructions.md and docs/IT_SECURITY_CHECKLIST.md and set up AIPA on this workstation step by step.
I want the enterprise_safe profile, remote access via Tailscale Serve, Blind Push notifications with ntfy, and the VS Code Copilot bridge (secret in SecretStorage, allowCommandExecution set to false, and requireLocalConfirmation set to true).
Automate everything you safely can and clearly guide me through any steps I need to install, sign in to, or confirm manually on my computer or phone.
```

Copilot will inspect the machine, build the Rust broker and VS Code bridge, configure `~/.aipa/.env` (`0600`), guide you through storing the bridge secret in VS Code **SecretStorage** (`AIPA Bridge: Set Secret (Keychain)`), **Tailscale Serve**, and **ntfy**, start the daemon, verify `/health` and `/v1/capabilities`, and output your one-time `aipa://pair?...&pair_code=...` link.

---

## Architecture Overview

```text
iPhone / iPad / Apple Watch (AIPA App)
   |
   +--> HTTPS over Tailscale Serve (https://<machine>.<tailnet>.ts.net)
   |       or LAN TLS (--network-mode lan_tls)
   v
[aipa-broker (Rust / Axum)]  --->  127.0.0.1:8765
   |-- Auth & Audit         : X-Aipa-Token (SHA-256 constant-time), audit.jsonl
   |-- Workspace Sandbox    : canonical path checks against ALLOWED_WORKSPACES
   |-- Copilot Bridge Client: http://127.0.0.1:8766 (HMAC/shared secret, read/write gated)
   |-- Antigravity Client   : local daemon discovery (personal mode)
   |-- Offline STT          : local whisper-cli + ffmpeg + ggml-small.bin
   |-- Issue Trackers       : Jira / local_markdown (ROADMAP.md) / Notion (personal only)
   +-- Push Notifications   : ntfy (Blind Push redacted under enterprise_safe)
```

---

## Workstation Prerequisites Checklist

> **Always-on requirement**: Because the broker (`aipa-broker`) runs locally on your workstation (zero third-party relay for your code), **that computer must stay powered on** while you use the mobile app. **Tailscale** provides the private HTTPS tunnel, and **ntfy** delivers push alerts to your phone.

**Included out of the box in `apps/apple/` (native Swift 6 / SwiftUI)**:
- Native **SF Symbols** icons, 4 ambient wallpapers (auto hour/weather), Markdown renderer with code copy.
- **Notifications & badges**: broker-synced unread chats (`UnreadSessionTracker`), **Chats** tab badge, **Home** anchor badge, and iOS app icon badge (`syncAppIconBadge`).
- **Morning Briefing** (`MorningBriefingView`) with voice summary across all projects.
- **Reusable Face ID / passcode gate** (`BiometricGateView`) for private modules.
- **Projects**: grouped task cards, iPad Kanban, full-swipe dispatch to chat, custom prompt notes, and live working spinner.
- **Long voice capture**: screen-awake recording, 90s chunked transcription, and retry storage.

Install these prerequisites before (or during) guided setup:

| Component | macOS | Windows | Purpose |
| :--- | :--- | :--- | :--- |
| **Rust (`cargo`)** | `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \| sh` | `winget install Rustlang.Rustup` (+ MSVC Build Tools) | Compiles `aipa-broker` release binary |
| **Node.js + `pnpm`** | `brew install node pnpm` | `winget install OpenJS.NodeJS.LTS` + `corepack enable pnpm` | Builds `extensions/vscode-aipa-bridge` |
| **Tailscale** (PC + Phone) | `brew install --cask tailscale` | `winget install Tailscale.Tailscale` | Private WireGuard tunnel + MagicDNS HTTPS (`tailscale serve`) |
| **ntfy** (Phone App) | App Store / Google Play (`ntfy`) | App Store / Google Play (`ntfy`) | Push alerts when tasks finish, block, or wait for approval |
| **VS Code + GitHub Copilot** | VS Code installed & signed in | VS Code installed & signed in | Hosts `vscode-aipa-bridge` on `127.0.0.1:8766` |
| **Whisper + FFmpeg** *(optional)* | `brew install whisper-cpp ffmpeg` | `winget install Gyan.FFmpeg` + `whisper-cli.exe` in `PATH` | Offline voice-to-prompt transcription (`ggml-small.bin`) |

---

## Manual Deterministic Setup (No AI Needed)

### macOS & Linux

```bash
# 1. Diagnose prerequisites, Tailscale, ntfy, and bridge status
./scripts/aipa-setup.sh --check

# 2. (Optional) Download offline Whisper model (~488 MB)
./scripts/aipa-setup.sh --download-whisper-model

# 3. Enable private Tailscale Serve HTTPS (never use `tailscale funnel` for work)
tailscale serve --bg http://127.0.0.1:8765

# 4. Generate ~/.aipa/aipa.toml + ~/.aipa/.env (mode 0600) + random ntfy topic
./scripts/aipa-setup.sh --non-interactive \
  --profile enterprise_safe \
  --agent copilot \
  --tracker local_markdown \
  --workspace "$PWD" \
  --network-mode tailscale \
  --public-host "$(tailscale status --json | python3 -c 'import sys,json; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')" \
  --ntfy-auto

# 5. Build & install vscode-aipa-bridge + sync secret into VS Code settings.json
./scripts/aipa-setup.sh --install-bridge

# 6. Install & start background daemon (launchd on macOS / systemd user on Linux)
./scripts/aipa-setup.sh --install-service
```

### Windows (PowerShell)

```powershell
# 1. Diagnose prerequisites, Tailscale, ntfy, and bridge status
powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 -Check

# 2. (Optional) Download offline Whisper model
powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 -DownloadWhisperModel

# 3. Enable private Tailscale Serve HTTPS
tailscale serve --bg http://127.0.0.1:8765

# 4. Generate %USERPROFILE%\.aipa\aipa.toml + .env + random ntfy topic
$tsHost = ((tailscale status --json | ConvertFrom-Json).Self.DNSName).TrimEnd('.')
powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 --non-interactive `
  --profile enterprise_safe `
  --agent copilot `
  --tracker local_markdown `
  --workspace "$PWD" `
  --network-mode tailscale `
  --public-host "$tsHost" `
  --ntfy-auto

# 5. Build & install vscode-aipa-bridge + sync secret into VS Code settings.json
powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 -InstallBridge

# 6. Register & start user Scheduled Task ('AIPA Broker', no admin required)
powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 -InstallService
```

After `--install-bridge` / `-InstallBridge`, open VS Code Command Palette (`Cmd+Shift+P` / `Ctrl+Shift+P`) and run **`Developer: Reload Window`** once so `AIPA Copilot Bridge` activates with the new secret.

---

## Security Profiles

| Capability | `enterprise_safe` (Default) | `personal` |
| :--- | :--- | :--- |
| Network Binding | Loopback (`127.0.0.1`) or Tailscale Serve / `lan_tls` | Flexible (loopback, Tailscale, LAN TLS) |
| Coding Agent | User-configured supported agents; CLI adapters are refused until they enforce OS confinement and approval-gated actions | User-configured agents |
| Workspace Access | Canonical allowlist, narrowed per agent when several agents are enabled | Canonical allowlist, narrowed per agent when several agents are enabled |
| Issue Trackers | `none`, `jira`, `local_markdown` only | `none`, `jira`, `local_markdown`, `notion` |
| Push Notifications | Blind Push (redacted: no code, paths, or repo names) | Full summary or Blind Push |
| Speech-to-Text | 100% local (`whisper-cli` + `ggml-small.bin`) | Local `whisper-cli` |
| Human Approval Gate | Required (`WAITING` state) for edits/commands | Configurable |

### Using Multiple Agents With Separate Workspaces

Agent roles are not hard-coded: the user chooses the enabled agents and assigns each one its permitted workspace roots. The first agent is the broker default:

```bash
./scripts/aipa-setup.sh --non-interactive --profile enterprise_safe \
  --agent copilot,antigravity \
  --workspace "$HOME/Work" --workspace "$HOME/Personal" \
  --agent-workspace copilot="$HOME/Work" \
  --agent-workspace antigravity="$HOME/Personal" \
  ...
```

- The app lists chats from both agents, each tagged with its agent, and asks which one to use when you start a new chat. Disconnected agents are shown but can't be selected.
- For any multi-agent setup, `--agent-workspace <agent>=<path>` is required for every enabled agent. Roots must be existing directories within a `--workspace` and must not overlap between agents, including through symlinks. The interactive wizard asks for missing roots; non-interactive setup rejects missing or overlapping assignments.
- Every broker requires at least one global allowed workspace. A single-agent broker uses that list; a multi-agent broker uses each agent's narrower list.
- The mobile workspace picker and the VS Code bridge use the selected agent's roots rather than exposing the global union of workspaces.
- Tracker dispatch goes only to the configured default agent. Put the intended tracker recipient first in `--agent`; requests targeting another agent are rejected.
- `enterprise_safe` refuses Claude/Codex/custom CLI adapters until those adapters enforce OS confinement and approval-gated actions. This capability restriction does not assign Copilot or Antigravity to a work or personal role.
- These are AIPA routing controls, not OS-level isolation: an agent process running as the same OS user may still access files outside AIPA's APIs, and users can paste data into any chat. Use OS-managed isolation where a strong boundary is required. Company-managed devices, accounts, providers, and data flows require IT approval.

---

## Customizing Your Assistant & Public vs Private Repos

After onboarding, you should not have to wire new modules manually. When you ask Copilot (or Antigravity) to add a workflow, it follows [docs/BUILD_YOUR_ASSISTANT.md](docs/BUILD_YOUR_ASSISTANT.md) to keep backend (`apps/broker-rs/src/extensions/`) and mobile UI (`apps/mobile/src/extensions/registry.ts`) modular without modifying core onboarding or security plumbing.

Before pushing customizations, choose your repository strategy:
- **Keep private (`scripts/aipa-detach-repo.sh --mode detach --origin <private-repo-url> --fresh-history`)**: recommended for company workflows, internal Jira URLs, or personal automations.
- **Share publicly (`scripts/aipa-detach-repo.sh --mode fork-branch`)**: creates a fork branch against `ai-portable-assistant` for clean upstream pull requests. Ensure no `.aipa/`, `.env`, tokens, or private business rules are staged.

---

## Mobile & Apple Watch Pairing

1. Open the **ntfy** app on your phone -> tap `+` -> subscribe to the `aipa-...` topic printed during setup.
2. Open **AIPA** on iPhone/iPad:
   - Paste the generated `aipa://pair?...` URI (or scan the pairing code).
   - Give your assistant a custom name (default `AIPA`, editable anytime in Console status).
   - Pick a theme (`Bosque`, `Oceano`, `Cosmos`, or `Pizarra`).
   - Run **Probar conexion** and verify `/health` + `/v1/capabilities`.
   - Optionally link a **Principal** chat and select your public/private repository preference.

---

## Further Documentation

- [ROADMAP.md](ROADMAP.md) — Current platform/agent support and upcoming milestones (Android, Codex CLI, Claude Code)
- [AGENTS.md](AGENTS.md) — Modularity, Zero-Emoji policy, and security guardrails
- [docs/ONBOARDING.md](docs/ONBOARDING.md) — Detailed onboarding flags, `.env` reference, and troubleshooting
- [docs/COPILOT_BRIDGE.md](docs/COPILOT_BRIDGE.md) — VS Code Copilot Bridge security model and commands
- [docs/BUILD_YOUR_ASSISTANT.md](docs/BUILD_YOUR_ASSISTANT.md) — Writing modular extensions and managing public vs private forks
- [docs/SECURITY.md](docs/SECURITY.md) — Security guarantees of `enterprise_safe`
