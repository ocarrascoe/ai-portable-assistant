# AI Portable Assistant (AIPA)

Portable mobile and wearable command center for local coding agents, built with a security-first Rust broker (`apps/broker-rs`), a loopback-only VS Code Language Model bridge (`extensions/vscode-aipa-bridge`), and an Expo/React Native + watchOS client (`apps/mobile`).

### Current Support Scope

- **Client devices (currently supported)**: **Apple iPhone**, **iPad**, and **Apple Watch** (selectable per workstation/profile during onboarding — e.g. pick `iPhone + Apple Watch` only on a corporate Mac with no iPad, using `bash scripts/deploy_apple_devices.sh --devices iphone,watch`).
- **Coding agents (currently supported)**: **GitHub Copilot** (via VS Code bridge) and **Antigravity** (local daemon).
- **On the roadmap** ([ROADMAP.md](ROADMAP.md)): **Android & Wear OS**, **OpenAI Codex CLI**, and **Claude Code**.

---

## Quick Start With GitHub Copilot (Recommended for Workstations)

Clone this repository on your Mac, Windows PC, or Linux workstation, open the folder in **VS Code**, open **GitHub Copilot Chat** (Agent mode), and paste this prompt:

```text
Lee .github/copilot-instructions.md y configúrame AIPA en este ordenador paso a paso.
Quiero perfil enterprise_safe, acceso remoto por Tailscale Serve, notificaciones con ntfy y conectar el bridge de VS Code Copilot.
Ejecuta automáticamente lo que puedas e indícame paso a paso todo lo que necesite instalar, iniciar sesión o confirmar manualmente en mi ordenador o móvil.
```

Copilot will inspect the machine, build the Rust broker and VS Code bridge, sync secrets silently into `~/.aipa/.env` and VS Code `settings.json`, guide you through installing/logging into **Tailscale** and **ntfy** on computer and phone, start the background daemon, verify `/health` and `/v1/capabilities` (`agent_connected: true`), and output your `aipa://pair?...` link.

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
