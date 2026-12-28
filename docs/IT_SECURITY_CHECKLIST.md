# Corporate IT Security Review Checklist (`enterprise_safe`)

Use this checklist before connecting **AI Portable Assistant (`AIPA`)** to a company workstation, corporate mobile device, or corporate repository.

## 1. Network & Transport
- [ ] Broker listens on `127.0.0.1:8765` behind **Tailscale Serve HTTPS** (or LAN TLS with valid leaf certificate `CA:FALSE`).
- [ ] Cleartext `http://` is blocked for all non-loopback hosts in both mobile (`aipaClient.ts`) and Watch (`WatchBrokerClient.swift`).
- [ ] `NSAllowsArbitraryLoads` is `false` on iOS.
- [ ] Confirm corporate VPN / firewall policy permits Tailscale or internal HTTPS transport to the workstation.

## 2. Authentication, Pairing & Approval Independence
- [ ] `AIPA_SECURITY_PROFILE=enterprise_safe` is enabled on the broker.
- [ ] Initial mobile enrollment uses the single-use `pairing_code` (`AIPA_PAIRING_CODE_HASH` / `AIPA_PAIRING_CODE_EXPIRES_AT`) generated locally on the host.
- [ ] Device public key (Ed25519) is immutable once registered (`409 Conflict` on overwrite attempts).
- [ ] Private approval key lives exclusively in OS Keychain with `requireAuthentication: true` and `AfterFirstUnlockThisDeviceOnly` (never cached in JS memory).
- [ ] `POST /v1/agents/sessions/{id}/interactions/respond` with `approved: true` rejects bearer-token-only requests (`403 Forbidden`).
- [ ] Verify rate limiting (`429`) and `0600` file permissions on `aipa.toml`, `.env`, `audit.jsonl`, `approved_devices.json`, and `pairing_state.json`.

## 3. Coding Agent Isolation & Host Controls
- [ ] `allowed_workspaces` contains only approved canonical repository paths.
- [ ] When multiple controllers run side by side (`copilot`, `antigravity`, `claude`, `codex`, `custom`), `agent_workspaces` confines each provider to its own approved subset.
- [ ] **GitHub Copilot Bridge (`vscode-aipa-bridge`)**:
  - [ ] Bridge secret stored in VS Code `SecretStorage` (`AIPA Bridge: Set Secret (Keychain)`), never in plaintext `settings.json`.
  - [ ] All `aipaBridge.*` settings enforce `"scope": "application"` and are read strictly from global scope.
  - [ ] `aipaBridge.allowCommandExecution` is `false` unless explicitly approved by IT.
  - [ ] `aipaBridge.requireLocalConfirmation` is `true`.
  - [ ] On macOS, command execution runs under Seatbelt `(deny file-read*)` with explicit workspace/runtime allowlist and fails closed where no OS sandbox exists.
- [ ] **CLI Providers (`claude`, `codex`, `custom`)**:
  - [ ] Provider API keys / OAuth sessions stay solely on the workstation (never sent to mobile or QR URIs).
  - [ ] Binaries are executed directly without a shell and confined to `allowed_workspaces`.

## 4. Data Privacy & Notifications
- [ ] External push notifications (`ntfy`) emit **Blind Push** messages only (no prompts, code snippets, paths, or repo names).
- [ ] Voice transcription runs offline via local `whisper-cli`; external cloud transcription endpoints are rejected under `enterprise_safe`.
- [ ] Trackers: `jira`, `local_markdown`, and `notion` are opt-in and only active when explicitly selected and configured (`none` disables tracking).
- [ ] `audit.jsonl` retention and access comply with corporate logging policy.

## 5. Sign-Off
- Workstation owner: `_________________________`  Date: `____________`
- IT / Security reviewer: `______________________`  Date: `____________`
- Approved providers: `[ ] copilot  [ ] antigravity  [ ] claude  [ ] codex  [ ] custom`
- Remote command execution approved: `[ ] No (Q&A + edits only)  [ ] Yes (sandboxed allowlist)`
