# VS Code Copilot Bridge (`vscode-aipa-bridge`)

`vscode-aipa-bridge` connects `aipa-broker` to your authenticated GitHub Copilot Language Model session inside VS Code while enforcing strict workstation isolation.

## Security Model

- Binds strictly to `127.0.0.1:8766` (loopback-only; never `0.0.0.0`) and rejects cross-origin browser requests (`Origin` header -> `403`).
- Rejects unauthenticated calls with `401` using constant-time verification (`crypto.timingSafeEqual`) against `X-Bridge-Secret`.
- `enterprise_safe` defaults: file modifications and workspace commands stay pending until explicitly approved from the mobile/Watch `WAITING` gate (`POST /v1/agents/sessions/{id}/interactions/respond`), with Face ID / biometric confirmation on iPhone.
- Strict command sandbox: `shell: false` (`execFile`), explicit subcommand allowlist (blocking package installs like `npm install`/`pnpm dlx` and mutating git commands), workspace symlink escape prevention, protected `.git/` and `.vscode/` edit rejection, and macOS Seatbelt OS sandbox (`sandbox-exec` denying network egress and credential directory reads).
- Untrusted tracker prompts (`<untrusted_issue_data>`) and sensitive manifest/CI edits deterministically elevate proposed actions to `risk_level: "high"`.
- `aipaBridge.secret` and `aipaBridge.allowedWorkspaces` are written only to your local VS Code user `settings.json` and `.aipa/.env` — never committed to Git.

## Automated Install & Secret Wiring (Recommended)

After running `aipa-setup.sh` or `aipa-setup.ps1` to generate `~/.aipa/.env` (`%USERPROFILE%\.aipa\.env` on Windows):

- **macOS / Linux**:
  ```bash
  ./scripts/aipa-setup.sh --install-bridge
  ```
- **Windows PowerShell**:
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 -InstallBridge
  # Or ultra-conservative Windows corporate mode (Q&A + reviewed file_edits only, no remote commands):
  powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 -InstallBridge -DisableRemoteCommands
  ```

This builds `extensions/vscode-aipa-bridge`, installs it directly into `~/.vscode/extensions/aipa.vscode-aipa-bridge-0.1.0/`, and merges `aipaBridge.secret`, `aipaBridge.allowedWorkspaces`, `aipaBridge.port = 8766`, and `aipaBridge.autoStart = true` into VS Code user `settings.json` without printing secrets to the terminal.

Then inside VS Code:
1. Confirm you are signed into **GitHub Copilot**.
2. Open Command Palette (`Cmd+Shift+P` / `Ctrl+Shift+P`) -> run **`Developer: Reload Window`**.

## Extension Development Host (Contributors Only)

If actively editing `extensions/vscode-aipa-bridge/src/`:

```bash
cd extensions/vscode-aipa-bridge
pnpm install
pnpm run typecheck
pnpm test
pnpm run build
```

You can then launch the extension in Extension Development Host (`F5` in VS Code inside `extensions/vscode-aipa-bridge`).

## VS Code Commands & Settings

Available commands (`Cmd+Shift+P` / `Ctrl+Shift+P`):
- `AIPA Bridge: Start Server`
- `AIPA Bridge: Stop Server`
- `AIPA Bridge: Show Status`

Settings (`settings.json`):
- `aipaBridge.secret` (string, matched to `AIPA_COPILOT_BRIDGE_SECRET` in `.env`)
- `aipaBridge.allowedWorkspaces` (string[], synced from `AIPA_ALLOWED_WORKSPACES`; required fail-closed)
- `aipaBridge.allowedCommands` (string[], optional extra safe binary basenames)
- `aipaBridge.allowCommandExecution` (boolean, default `true`; set `false` for Q&A + `file_edit` only mode)
- `aipaBridge.port` (number, default `8766`)
- `aipaBridge.autoStart` (boolean, default `true`)

## Troubleshooting `agent_connected: false`

1. Run **`Developer: Reload Window`** in VS Code after `--install-bridge` / `-InstallBridge`.
2. Open VS Code **Output** panel -> select **`AIPA Copilot Bridge`** to check startup logs.
3. Run **`AIPA: Show Copilot Bridge Status`** in Command Palette to verify `127.0.0.1:8766` is listening.
4. Ensure GitHub Copilot is signed in and has active chat model access in VS Code.
5. Re-run `--install-bridge` / `-InstallBridge` if you regenerated `.env` so `aipaBridge.secret` stays in sync with `AIPA_COPILOT_BRIDGE_SECRET`.
