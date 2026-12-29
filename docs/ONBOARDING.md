# Onboarding Guide (`AI Portable Assistant / AIPA`)

This guide covers full deterministic setup on **macOS**, **Linux**, and **Windows** — either driven by a VS Code GitHub Copilot agent following `.github/copilot-instructions.md` or executed manually with `scripts/aipa-setup.sh` / `scripts/aipa-setup.ps1`.

Zero AI calls are required for configuration, secret generation, TLS certificate creation, VS Code bridge wiring, or pairing URI creation.

> **Current Support Scope**: Clients currently support **Apple devices (iPhone, iPad, Apple Watch)** — selectable per profile/workstation (e.g. `bash scripts/deploy_apple_devices.sh --devices iphone,watch` when deploying only to iPhone + Watch) — and coding agents **GitHub Copilot** and **Antigravity**. Android, OpenAI Codex CLI, and Claude Code are planned in [ROADMAP.md](../ROADMAP.md).

---

## 1. Environment Check

Check tools, Tailscale login status, VS Code bridge installation, `ntfy` configuration, and Whisper offline assets without modifying any files:

- macOS / Linux:
  ```bash
  ./scripts/aipa-setup.sh --check
  ```
- Windows PowerShell:
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 -Check
  ```

Optional offline Whisper model download (`~/.aipa/models/ggml-small.bin`, ~488 MB):
- macOS / Linux: `./scripts/aipa-setup.sh --download-whisper-model`
- Windows PowerShell: `powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 -DownloadWhisperModel`

---

## 2. Tailscale Setup (Workstation + Mobile Device)

For remote access outside local Wi-Fi — especially on restricted corporate networks — AIPA uses **Tailscale Serve**:

1. Install **Tailscale** on your workstation:
   - macOS: `brew install --cask tailscale` (or App Store / https://tailscale.com/download/mac)
   - Windows: `winget install Tailscale.Tailscale` (or https://tailscale.com/download/windows)
2. Install **Tailscale** on your iPhone/iPad/Android and **sign in with the exact same account** on both devices.
3. Verify connectivity on the workstation:
   ```bash
   tailscale status
   ```
4. Expose only the local broker loopback listener over private Tailnet HTTPS:
   ```bash
   tailscale serve --bg http://127.0.0.1:8765
   ```
   - If Tailscale prompts with a one-time tailnet URL to enable HTTPS Certificates / MagicDNS Serve, open that link in your browser, click **Enable**, and re-run `tailscale serve --bg http://127.0.0.1:8765`.
   - **Never run `tailscale funnel`** when using `enterprise_safe`: `serve` limits access strictly to devices signed into your private tailnet; `funnel` exposes traffic to the public internet.

---

## 3. ntfy Push Notifications Setup

Under `enterprise_safe`, external pushes use redacted **Blind Push** payloads (status + short badge only — never code, workspace paths, prompts, or repository names).

1. During setup, pass `--ntfy-auto` (generates a high-entropy unguessable topic `aipa-<32-hex>`) or `--ntfy-topic <your-topic>`.
2. Install **ntfy** on iOS or Android.
3. Tap **+** (**Subscribe to topic**), enter the generated `aipa-...` topic name, and save (default server: `https://ntfy.sh`, or set `AIPA_NTFY_BASE_URL` in `~/.aipa/.env` for an internal corporate ntfy server).
4. Verify delivery:
   ```bash
   curl -H "Title: AIPA Ready" -d "Test push from workstation" https://ntfy.sh/<your-topic>
   ```

---

## 4. Security Profiles & Network Modes

| Option | Values | Notes |
| :--- | :--- | :--- |
| `--profile` | `enterprise_safe` (default), `personal` | `enterprise_safe` locks workspaces, enforces TLS/loopback, and redacts push alerts. |
| `--agent` | Any supported agent or comma-separated list | `copilot` routes through `vscode-aipa-bridge` on `127.0.0.1:8766`. The first agent is the default; the app lets you pick one per new chat. Agent roles are user-configured, not hard-coded. |
| `--agent-workspace` | `<agent>=<path>` (repeatable) | Limits the agent's sessions to these directories inside `--workspace`. Required for every agent in any multi-agent setup; roots assigned to different agents must not overlap. |
| `--copilot-bridge-port` | `1024`–`65535` | Sets this broker's local Copilot bridge endpoint; defaults to `8766`. It must differ from the broker port. This does not start or configure a separate bridge. |
| `--tracker` | `none` (default), `local_markdown`, `jira`, `notion` | Optional; choose whichever tracker fits your workflow (none are required). |
| `--network-mode` | `loopback` (default), `tailscale`, `lan_tls` | `tailscale` + `--public-host <node>.<tailnet>.ts.net` generates an `https://` MagicDNS URI while binding `127.0.0.1:8765` safely. |
| `--ntfy-auto` | *(flag)* | Generates a random unguessable `aipa-<uuid>` topic automatically. |

For interactive multi-agent setup, provide each agent's paths when prompted. For non-interactive setup, supply one or more `--agent-workspace` flags per agent. Existing multi-agent configurations must add these assignments before restarting; a missing, empty, nonexistent, or overlapping assignment is rejected. Every broker needs at least one global allowed workspace; a single-agent setup uses that list. Tracker dispatch targets only the configured default agent.

`enterprise_safe` rejects the current Claude/Codex/custom CLI adapters until they enforce OS confinement and approval-gated actions. AIPA's per-agent routing controls do not isolate OS processes or prevent manually pasted data from crossing chats. Strong separation requires OS-managed isolation and any required company approval.

These are AIPA access controls, not OS-level isolation or protection against manually pasted data. Company-managed devices, accounts, providers, and data flows require IT approval.

New setup bundles place broker-owned state in `.aipa-state` under the selected
output directory. Setup refuses to overwrite an existing `aipa.toml` or `.env`, or reuse a
nonempty `.aipa-state`; use a new output directory. It does not migrate
old state. Existing configurations without `state_dir` retain their previous
locations. Separate state directories alone do **not** isolate profiles: clients,
provider histories and shared services still need additional work. Do not mix
corporate and personal data using the current profile switching feature.

When adding another profile, plan a separate broker output/state directory,
listening port, API credential, approval identity, tracker account, workspace
and provider account. Copilot also needs an independent bridge endpoint and
secret. The setup scripts currently reuse global service and VS Code bridge
configuration, and do not verify all of these resources are independent.
The clients reject obvious repeated broker URLs or API tokens, but cannot detect
aliases or shared underlying resources. Existing profiles are not migrated or
automatically checked. A changed connection or classification needs a new profile.

For an additional setup bundle, choose a new `--output-dir`, `--bind-addr` and
`--copilot-bridge-port`. For example, a second broker can use
`--bind-addr 127.0.0.1:18765 --copilot-bridge-port 18766`. Its Copilot bridge
must separately be configured to listen on port `18766` using that bundle's
bridge secret and permitted workspaces. The current `--install-bridge` and
`--install-service` helpers write global settings and do not configure multiple
profiles: do not run them to set up a second profile.

For local testing, start each bundle in a separate terminal with its absolute
directory:

```bash
./scripts/broker_runner.sh --profile-dir /absolute/path/to/first
./scripts/broker_runner.sh --profile-dir /absolute/path/to/second
```

The runner starts with a minimal environment, then loads that bundle's `.env`;
required proxy and integration settings must be included in the bundle. It still
uses the same OS user and home directory and does not isolate providers, accounts
or files. The `.env` file is executed as shell configuration: use only a trusted
bundle and protect it from changes by other users. `AIPA_BROKER_BIN`, if set when
invoking the runner, chooses the executable for either profile. This command does
not install or manage background services.

Different local ports do not automatically create different mobile-accessible
URLs. In particular, the default Tailscale Serve pairing URL uses port 443 for
both bundles. Do not reuse that URL for two profiles: configure distinct,
authorized HTTPS endpoints separately before pairing. The setup wizard does not
configure or validate those endpoints.

The VS Code extension supports multiple loopback endpoints through the
**user/application** setting `aipaBridge.profiles` (workspace settings are
ignored). Each entry needs a unique `id`, `port` and non-overlapping existing
absolute `allowedWorkspaces`; each port must match its broker's
`--copilot-bridge-port`. Use **AIPA Bridge: Set Secret (Keychain)** to select
each profile and enter the `AIPA_COPILOT_BRIDGE_SECRET` from its own bundle;
never put these secrets in settings. All configured profiles must have
distinct secrets before any endpoint starts. Changing a profile's port or
workspaces requires setting its secret again. In this mode remote commands are
disabled and local confirmation is required for proposed actions. An explicit
empty profile list stops the endpoints rather than falling back to the legacy
bridge; remove the setting only if intentionally returning to that bridge.

For example, on macOS in VS Code user settings, replacing the paths with real directories:

```json
"aipaBridge.profiles": [
  { "id": "first", "port": 8766, "allowedWorkspaces": ["/path/to/first"] },
  { "id": "second", "port": 18766, "allowedWorkspaces": ["/path/to/second"] }
]
```

These endpoints share one VS Code process and Copilot account. They do not
isolate accounts or provider-side context, and the extension cannot verify
whether the configured account may handle a given classification. The port
option alone does not establish isolation, confirm account separation or verify
that ports are available. Running multiple brokers for mobile access and
validating account boundaries still require additional setup and device testing.

Notifications from another broker may still appear on the device. Tapping a
mobile notification or session link without the active profile identifier does
not open a conversation automatically; select it manually. A disconnected Watch
cannot be cleared immediately, and after reinstalling the phone app the Watch may
need to be reset and paired again.

### Network Mode Behavior Under `enterprise_safe`

1. **`tailscale` + MagicDNS Serve (Recommended)**:
   - Broker binds safely to `127.0.0.1:8765`.
   - Pass `--network-mode tailscale --public-host <node>.<tailnet>.ts.net`.
   - `setup` generates `Broker URL: https://<node>.<tailnet>.ts.net` using Tailscale's valid certificate on port `443`.
   - Any `tailscale` configuration that would produce a plain `http://` URL (no MagicDNS `--public-host`, or a non-loopback bind) is rejected before secrets are written, because the iPhone/Watch clients refuse remote HTTP.
2. **`loopback`**:
   - Broker binds `127.0.0.1:8765`, emits `http://127.0.0.1:8765`. Ideal for local simulators or USB debugging.
3. **`lan_tls`**:
   - Broker binds `0.0.0.0:8765` (never `localhost` in pairing URI) and runs OpenSSL to create `tls-cert.pem` + mode-`0600` `tls-key.pem` with SAN entries (`DNS:localhost`, `IP:127.0.0.1`, LAN/public IP).

---

## 5. Run Setup (`~/.aipa` / `%USERPROFILE%\.aipa`)

### macOS & Linux

```bash
TS_DNS="$(tailscale status --json | python3 -c 'import sys,json; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')"
./scripts/aipa-setup.sh --non-interactive \
  --profile enterprise_safe \
  --agent copilot \
  --tracker local_markdown \
  --workspace "$PWD" \
  --network-mode tailscale \
  --public-host "$TS_DNS" \
  --ntfy-auto
```

### Windows PowerShell

```powershell
$tsDns = ((tailscale status --json | ConvertFrom-Json).Self.DNSName).TrimEnd('.')
powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 --non-interactive `
  --profile enterprise_safe `
  --agent copilot `
  --tracker local_markdown `
  --workspace "$PWD" `
  --network-mode tailscale `
  --public-host "$tsDns" `
  --ntfy-auto
```

Notes:
- By default both wrapper scripts store outputs in `~/.aipa/` (`%USERPROFILE%\.aipa\` on Windows), keeping all credentials completely outside the Git repository.
- On Windows, pass multiple workspaces separated by `;` (`C:\RepoA;D:\RepoB`). On macOS/Linux use `:` (`/path/a:/path/b`).

Generated files:
- `aipa.toml`: non-secret runtime configuration and SHA-256 `token_hash` digest.
- `.env` (Unix mode `0600`): `AIPA_TOKEN_HASH`, `AIPA_COPILOT_BRIDGE_SECRET`, `AIPA_NTFY_TOPIC`, tracker credentials, and `AIPA_ALLOWED_WORKSPACES`.
- `tls-cert.pem` / `tls-key.pem` (mode `0600`, only in `lan_tls` mode).

---

## 6. Automated VS Code Bridge & Background Service

```bash
# macOS / Linux
./scripts/aipa-setup.sh --install-bridge
./scripts/aipa-setup.sh --install-service
```

```powershell
# Windows PowerShell
powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 -InstallBridge
powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 -InstallService
```

Inside VS Code:
1. Confirm you are signed into **GitHub Copilot**.
2. Open Command Palette (`Cmd+Shift+P` / `Ctrl+Shift+P`) -> run **`Developer: Reload Window`**.

Verify everything is running:
1. `curl http://127.0.0.1:8765/health` returns `{"status":"ok"}`.
2. `GET /v1/capabilities` (with header `X-Aipa-Token: <token from aipa://pair>`) returns `"agent_connected": true`.
3. `curl https://<node>.<tailnet>.ts.net/health` returns `{"status":"ok"}`.

---

## 7. Pair Mobile & Apple Watch

Paste the generated `aipa://pair?...` URI into the **AIPA** onboarding screen on iPhone/iPad:

1. Verify the connection (`Probar conexion`).
2. Assign your assistant's custom name (defaults to `AIPA`; editable later in Console status).
3. Select a visual theme (`Bosque`, `Oceano`, `Cosmos`, or `Pizarra`).
4. Optionally select or skip a Principal chat.
5. Choose whether custom extensions live in a public fork or a private detached repo (`scripts/aipa-detach-repo.sh`).

---

## 8. Build & Install the Native Swift App (iPhone / iPad)

Apple Developer teams require a **globally unique Bundle Identifier**. If Xcode rejects `dev.aipa.assistant` as already taken, pass your own `--app-name` (which automatically derives a unique Bundle ID) or specify `--bundle-id` explicitly.

1. Install XcodeGen once on your Mac: `brew install xcodegen`.
2. Connect your iPhone (USB or same Wi-Fi with **Developer Mode** enabled).
3. Run the deploy script with your Team ID and custom assistant name:

```bash
bash scripts/deploy_apple_native.sh \
  --team-id YOUR_TEAM_ID \
  --app-name "YourBotName"
```

Optional: pass `--bundle-id com.yourname.assistant` to set the exact identifier yourself. The Live Activity (`.liveactivity`) and Apple Watch (`.watchkitapp`) targets automatically derive their identifiers from `AIPA_BUNDLE_ID`.

To build manually in Xcode instead:

```bash
cd apps/apple && xcodegen generate && open AIPA.xcodeproj
```

Then select the `AIPA` target, choose your **Team**, set a unique **Bundle Identifier**, select your iPhone, and press **Run (`Cmd+R`)**. On the first install with a free Apple account, trust the developer profile under **iPhone Settings → General → VPN & Device Management**.
