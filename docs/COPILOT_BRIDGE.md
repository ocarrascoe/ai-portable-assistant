# VS Code Copilot Bridge (`vscode-aipa-bridge`)

`vscode-aipa-bridge` connects `aipa-broker` to your authenticated GitHub Copilot Language Model session inside VS Code while enforcing strict workstation isolation.

## Security Model

- Binds strictly to `127.0.0.1:8766` (loopback-only; never `0.0.0.0`).
- Rejects unauthenticated calls with `401` using constant-time verification (`crypto.timingSafeEqual`) against `X-Aipa-Bridge-Secret`.
- `enterprise_safe` defaults: file modifications and workspace commands stay pending until explicitly approved from the mobile/Watch `WAITING` gate (`POST /v1/agents/sessions/{id}/approve`).
- `aipaBridge.secret` is written only to your local VS Code user `settings.json` and `.aipa/.env` — never committed to Git.

## Automated Install & Secret Wiring (Recommended)

After running `aipa-setup.sh` or `aipa-setup.ps1` to generate `~/.aipa/.env` (`%USERPROFILE%\.aipa\.env` on Windows):

- **macOS / Linux**:
  ```bash
  ./scripts/aipa-setup.sh --install-bridge
  ```
- **Windows PowerShell**:
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts\aipa-setup.ps1 -InstallBridge
  ```

This builds `extensions/vscode-aipa-bridge`, installs it directly into `~/.vscode/extensions/aipa.vscode-aipa-bridge-0.1.0/`, and merges `aipaBridge.secret`, `aipaBridge.port = 8766`, and `aipaBridge.autoStart = true` into VS Code user `settings.json` without printing secrets to the terminal.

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
- `AIPA: Start Copilot Bridge`
- `AIPA: Stop Copilot Bridge`
- `AIPA: Show Copilot Bridge Status`

Settings (`settings.json`):
- `aipaBridge.secret` (string, matched to `AIPA_COPILOT_BRIDGE_SECRET` in `.env`)
- `aipaBridge.port` (number, default `8766`)
- `aipaBridge.autoStart` (boolean, default `true`)

## Troubleshooting `agent_connected: false`

1. Run **`Developer: Reload Window`** in VS Code after `--install-bridge` / `-InstallBridge`.
2. Open VS Code **Output** panel -> select **`AIPA Copilot Bridge`** to check startup logs.
3. Run **`AIPA: Show Copilot Bridge Status`** in Command Palette to verify `127.0.0.1:8766` is listening.
4. Ensure GitHub Copilot is signed in and has active chat model access in VS Code.
5. Re-run `--install-bridge` / `-InstallBridge` if you regenerated `.env` so `aipaBridge.secret` stays in sync with `AIPA_COPILOT_BRIDGE_SECRET`.
