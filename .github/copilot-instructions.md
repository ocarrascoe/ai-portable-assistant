# GitHub Copilot Instructions for `ai-portable-assistant` (`AI Portable Assistant / AIPA`)

This repository has **two operating modes**:
- **Mode A (First-Time Workstation Bootstrap)**: When the user asks you to set up, install, or onboard AIPA on a workstation (corporate or personal, Windows, macOS, or Linux), execute the automated setup steps and actively guide the user through every manual OS/phone action required (Tailscale, `ntfy`, Copilot sign-in, Whisper).
- **Mode B (Post-Onboarding Modular Extensions)**: When the user asks to add features or integrations after setup, customize AIPA cleanly using modular extension points and enforce public-vs-private Git separation.

Never print or echo raw secrets (`AIPA_COPILOT_BRIDGE_SECRET`, `AIPA_JIRA_API_TOKEN`, `AIPA_NOTION_API_TOKEN`, or `AIPA_TOKEN_HASH`) into chat logs or commit them to Git. Secrets live only in `~/.aipa/.env` (`%USERPROFILE%\.aipa\.env` on Windows) and VS Code user `settings.json`. Only share the generated `aipa://pair?...` URI and the non-secret `ntfy` topic name with the user for mobile pairing.

---

## Mode A: First-Time Workstation Bootstrap

When the user asks to configure AIPA on this machine:

### Step 1: Diagnose the Environment First
Detect the OS and run the non-destructive check script:
- macOS / Linux:
  ```bash
  ./scripts/aipa-setup.sh --check
  ```
- Windows PowerShell:
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 -Check
  ```

Ask the user one short, structured batch of questions if they have not already answered them:
1. **Profile**: `enterprise_safe` (default for company machines: strict workspace allowlist, Copilot bridge by default, redacted Blind Push, blocks Notion/consumer plugins) or `personal`.
2. **Coding agents**: `copilot`, `antigravity`, or both (`--agent copilot,antigravity`, first is the default; the user picks the agent per new chat in the app). If a work machine combines company Copilot with a personal Antigravity, recommend `--agent-workspace antigravity=<personal path>` so the personal agent cannot start chats in company repositories.
3. **Apple target devices**: which Apple devices will pair with this workstation (`iPhone`, `iPad`, `Apple Watch` — e.g. `iphone,watch` on a corporate Mac without an iPad). Note upfront that **Apple devices (iPhone, iPad, Apple Watch)** and **GitHub Copilot / Antigravity** are supported today; Android, OpenAI Codex CLI, and Claude Code are tracked in `ROADMAP.md`.
4. **Allowed workspaces**: directory path(s) the mobile app can inspect/control (default: current repository path). Note: on Windows pass semicolon-separated (`;`) paths when multiple workspaces are used; on macOS/Linux use colon (`:`).
5. **Issue tracker**: `none` (default), `local_markdown` (`ROADMAP.md`), or `jira` (`notion` is disallowed under `enterprise_safe`).
6. **Voice input (optional)**: whether they want local offline `whisper-cli` + `ffmpeg` + `ggml-small.bin`.
7. **Remote command mode (Windows workstations)**: ask whether they want allowlisted test/read commands enabled or Q&A + reviewed `file_edit`s only (pass `-DisableRemoteCommands` to `-InstallBridge` on corporate Windows since OS-level Seatbelt isolation applies only to macOS).

### Step 2: Guide User Through Required Manual Installations & Logins
Before moving on, inspect `--check` output and clearly guide the user step-by-step on any missing prerequisite that requires OS permissions, SSO login, or a mobile app:

1. **Rust toolchain (`cargo`, `rustc`) & Build Tools** (required to build `aipa-broker`):
   - macOS: `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`
   - Windows: `winget install Rustlang.Rustup` (and Microsoft C++ Build Tools if `link.exe` is missing).
2. **Node.js LTS + `pnpm` + VS Code `code` CLI** (required for `vscode-aipa-bridge`):
   - macOS: `brew install node pnpm`
   - Windows: `winget install OpenJS.NodeJS.LTS` then `corepack enable pnpm`.
3. **Tailscale (Desktop + Mobile Phone — REQUIRED for secure remote access)**:
   - If `tailscale` is missing or not logged in:
     - macOS: `brew install --cask tailscale` (or Mac App Store / https://tailscale.com/download/mac), launch Tailscale, and sign in.
     - Windows: `winget install Tailscale.Tailscale` (or https://tailscale.com/download/windows), launch Tailscale from the system tray, and sign in.
     - Phone: instruct the user to install **Tailscale** on iPhone/iPad/Android and **sign in with the exact same Tailscale account**.
   - Once `tailscale status` reports connected, capture the machine's MagicDNS hostname (`<node>.<tailnet>.ts.net` via `tailscale status --json`) and enable **private Tailscale Serve HTTPS** (forwarding Tailnet port 443 to loopback `http://127.0.0.1:8765`):
     ```bash
     tailscale serve --bg http://127.0.0.1:8765
     ```
   - **Important**: If Tailscale responds with an admin activation URL (to enable MagicDNS / HTTPS Certificates / Serve in the tailnet), pause and instruct the user to open that URL once and click **Enable**, then re-run `tailscale serve --bg http://127.0.0.1:8765`.
   - **Security rule**: NEVER use `tailscale funnel` under `enterprise_safe` (`tailscale serve` restricts access strictly to devices in the user's private Tailscale tailnet; `funnel` exposes to the public internet).
   - If Tailscale Serve is unavailable under corporate policy, fall back to `--network-mode lan_tls` on trusted local network (`--public-host <LAN_OR_TAILSCALE_IP>`).
4. **ntfy Push Notifications (Mobile App Subscription)**:
   - Explain that under `enterprise_safe`, push payloads use **Blind Push** (redacted title/status only; zero code, file paths, or repo names leave the machine).
   - Pass `--ntfy-auto` during setup to generate a high-entropy unguessable topic (`aipa-<uuid>`).
   - Guide the user to install the **ntfy** mobile app (iOS App Store / Google Play), tap `+` (**Subscribe to topic**), keep `https://ntfy.sh` (or their internal server), and subscribe to the `aipa-...` topic printed after setup.
5. **Whisper Offline STT (Only if voice prompts were requested)**:
   - macOS: `brew install whisper-cpp ffmpeg` and `./scripts/aipa-setup.sh --download-whisper-model`
   - Windows: `winget install Gyan.FFmpeg`, install `whisper-cli.exe` from `ggml-org/whisper.cpp` releases onto `PATH`, and run `powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 -DownloadWhisperModel`.

### Step 3: Run Deterministic Broker Setup
Run setup non-interactively targeting `~/.aipa` (`%USERPROFILE%\.aipa` on Windows) with Tailscale Serve HTTPS (`--network-mode tailscale --public-host <MAGICDNS_HOST.ts.net>`) and `--ntfy-auto`. For multiple agents under `enterprise_safe`, ask the user for separate, non-overlapping workspace roots and add one or more `--workspace` and `--agent-workspace <agent>=<path>` flags for every enabled agent. Never infer that an agent account is authorized for company data; obtain company IT approval.
- macOS / Linux:
  ```bash
  ./scripts/aipa-setup.sh --non-interactive \
    --profile enterprise_safe \
    --agent <copilot|antigravity|copilot,antigravity> \
    --tracker <none|local_markdown|jira> \
    --workspace "<WORKSPACE_PATH>" \
    --network-mode tailscale \
    --public-host "<MAGICDNS_HOST.ts.net>" \
    --ntfy-auto
  ```
- Windows PowerShell:
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 --non-interactive `
    --profile enterprise_safe `
    --agent <copilot|antigravity|copilot,antigravity> `
    --tracker <none|local_markdown|jira> `
    --workspace "<C:\Path\To\Workspace>" `
    --network-mode tailscale `
    --public-host "<MAGICDNS_HOST.ts.net>" `
    --ntfy-auto
  ```
- Capture the printed `Pairing URI (aipa://pair?...)` and `ntfy topic (aipa-...)` for Step 6.
- If `tracker` is `jira`, explain how to populate `AIPA_JIRA_BASE_URL`, `AIPA_JIRA_EMAIL`, `AIPA_JIRA_API_TOKEN`, and `AIPA_JIRA_PROJECT_KEY` in `~/.aipa/.env` (or `%USERPROFILE%\.aipa\.env`).

### Step 4: Install & Wire VS Code Copilot Bridge Automatically
Build and install `extensions/vscode-aipa-bridge` directly into VS Code and sync `aipaBridge.secret` silently from `.env` into VS Code user `settings.json`:
- macOS / Linux:
  ```bash
  ./scripts/aipa-setup.sh --install-bridge
  ```
- Windows PowerShell:
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 -InstallBridge
  ```

Then **instruct the user** to perform two actions inside VS Code:
1. Confirm they are signed in to **GitHub Copilot** in VS Code.
2. Open Command Palette (`Cmd+Shift+P` on macOS, `Ctrl+Shift+P` on Windows/Linux) -> run **`Developer: Reload Window`** once (then optionally check **`AIPA: Show Copilot Bridge Status`**).

### Step 5: Start Background Broker Service & Verify End-to-End
Install and start the background daemon:
- macOS / Linux: `./scripts/aipa-setup.sh --install-service`
- Windows PowerShell: `powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 -InstallService`

Wait 2 seconds, then verify health, bridge connectivity, HTTPS Tailscale Serve, and push notifications:
1. Check `http://127.0.0.1:8765/health` returns `{"status":"ok"}`.
2. Query `http://127.0.0.1:8765/v1/capabilities` using the pairing token (`X-Aipa-Token`) without echoing the token itself — confirm `"profile": "enterprise_safe"`, `"agent_provider": "copilot"`, and `"agent_connected": true`.
   - If `"agent_connected": false`, remind the user to run **`Developer: Reload Window`** in VS Code and check Output -> `AIPA Copilot Bridge`.
3. Check `https://<MAGICDNS_HOST.ts.net>/health` returns `{"status":"ok"}`.
4. Send one harmless test ping to `https://ntfy.sh/<ntfy_topic>` (`Title: AIPA Ready`) and confirm the user received it on their phone.

### Step 6: Finish Pairing on iPhone / iPad / Apple Watch
Give the user a clean final summary containing ONLY:
- Confirmation of running components (Broker `:8765`, Bridge `:8766`, Tailscale Serve HTTPS, Daemon).
- Their **`ntfy` topic** (`aipa-...`) to subscribe in the **ntfy** app.
- Their **`aipa://pair?...` pairing link** to paste in the **AIPA** app onboarding wizard (where they can assign a custom assistant name, choose a theme, optionally pick a Principal chat, and choose public fork vs private repo).

---

## Mode B: Post-Onboarding Modular Customization

When a user asks you to customize AIPA into new workflows or integrations after onboarding:

1. **Interview Briefly First**: Ask one concise set of clarifying questions (what workflow they want to automate, what tools/APIs are involved, whether it runs under `enterprise_safe` or `personal`, and whether it surfaces on Mobile, Apple Watch, or both) before generating modules.
2. **Read the Extension Architecture**: Follow `AGENTS.md` and `docs/BUILD_YOUR_ASSISTANT.md` before modifying core files.
3. **Use Modular Extension Points (Zero Manual Setup)**:
   - Backend endpoints: implement `ExtensionModule` in `apps/broker-rs/src/extensions/` (`allowed_in_enterprise_safe()` must default `false` for consumer services and `true` only for safe/company-approved integrations).
   - Mobile screens: register components in `apps/mobile/src/extensions/registry.ts` rather than editing Onboarding internals or `useProfileStore.ts`.
4. **Public vs Private Repo Check Before Pushing**:
   - Explicitly clarify whether the user's customization should remain **private** (personal/work secrets, internal trackers/logic) or be **shared publicly** as a clean upstream contribution.
   - Guide them to use `scripts/aipa-detach-repo.sh --mode fork-branch` (public fork/PR) or `--mode detach --origin <private-repo> --fresh-history` (private repository), never pushing `.aipa/`, `.env`, or proprietary integrations to a public remote.
5. **Preserve Core Security**:
   - Keep every new route behind `security::verify_token`.
   - Validate all filesystem inputs with `security::resolve_safe_workspace`.
   - Record mutating operations with `security::append_audit_log`.
   - Keep external pushes redacted (`notifications::format_notification_message`) under `enterprise_safe`.
6. **Verify Before Concluding**: Run `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`, `npx vitest run`, and `npx tsc --noEmit` on modified components.
