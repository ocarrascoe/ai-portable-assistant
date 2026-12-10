# Security Architecture (`enterprise_safe` vs `personal`)

## Non-Negotiable Guarantees in `enterprise_safe`
1. **Strict Workspace Confinement**: Every file or session path is resolved with `std::fs::canonicalize` and rejected (`403 Forbidden`) if outside `ALLOWED_WORKSPACES`, including symlinks pointing outside allowed directories.
2. **Human-in-the-Loop Gating**: Any shell command or workspace file modification proposed by an agent transitions the session to `WAITING` and pauses execution until explicitly approved via `POST /v1/agents/sessions/{id}/interactions/respond`.
3. **Blind Push Notifications**: External push channels never receive source code snippets, prompts, repo names, ticket titles, or file paths while `enterprise_safe` is active. Only generic status alerts (e.g. `"Session requires confirmation"`) are emitted.
4. **Loopback Bridge Isolation**: `vscode-aipa-bridge` binds exclusively to `127.0.0.1` and requires a per-installation `X-Bridge-Secret` (`HMAC`/token). Corporate Copilot OAuth tokens remain inside VS Code and are never exported to the broker or mobile client.
5. **Offline Audio Privacy**: Voice transcription runs locally via `whisper-cli` (`whisper.cpp`) and rejects external cloud transcription calls when `enterprise_safe` is enabled.
6. **Audit Trail**: Every authenticated state-changing API call and agent approval/rejection is appended to the local `audit.jsonl` log with timestamp, device identifier, and decision outcome.
7. **Kernel-Enforced Bridge Writes (macOS)**: Approved commands and file edits run under a Seatbelt (`sandbox-exec`) profile. The kernel resolves symlinks at open time, so a directory swapped for a symlink cannot redirect a write outside the workspace. Writes to `.git/` and `.vscode/` at any depth (case-insensitive) are denied, and sandboxed code cannot reach LaunchServices or send AppleEvents (`open`, `osascript`) to launch processes outside the sandbox. On Linux, file edits verify the opened descriptor via `/proc/self/fd` before truncating; other platforms keep userspace checks only.

## Known Residual Risks
- The command sandbox is `(allow default)` with targeted denies rather than `(deny default)`; it allows reads of toolchain paths such as `/opt/homebrew` and `/usr/local`, and writes to the per-user temp directory (`/private/var/folders`). Keep `aipaBridge.allowCommandExecution` disabled (the default) unless required.
- Allowlisted build/test commands (`npm test`, `cargo test`, `pytest`, ...) execute repository code inside that sandbox; treat approving them like running the repository's tests locally.
