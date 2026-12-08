# AI Portable Assistant (AIPA) — Agent Guidelines

**AI Portable Assistant (`AIPA`)** (template repository `ai-portable-assistant`) is an enterprise-safe, vendor-neutral mobile and Apple Watch companion for coding agents (`GitHub Copilot` and `Antigravity`).

## Post-Onboarding Zero-Manual-Setup Rule
After initial onboarding, the user should NOT have to edit config files manually, wire Rust/mobile boilerplate by hand, or run CLI build/deploy scripts themselves. Whenever the user asks their connected agent to add a capability, theme, integration, or automation:
1. **Build Modularly by Default**:
   - Rust backend: implement `ExtensionModule` in `apps/broker-rs/src/extensions/<module>.rs`, mounted behind `verify_token` (`/v1/ext/<id>/*`), and register it in `apps/broker-rs/src/extensions/mod.rs::default_extensions()`.
   - Mobile UI: create a focused view in `apps/mobile/src/extensions/<Module>View.tsx` and register it in `apps/mobile/src/extensions/registry.ts` (`CUSTOM_MODULES`) keyed by `capabilities.extensions`.
   - Keep core files untouched except the single registry registration line.
2. **Clarify & Enforce Public vs. Private Visibility (Pre-Publish Guide)**:
   - Always clarify with the user whether the new feature is meant to be **Public (upstreamable / shared via fork & PR)** or **Private (personal or internal company repository)**:
     - **Public / Upstream (`fork-branch`)**: Must stay 100% generic and vendor-neutral (zero hardcoded personal names, paths, private IPs, secrets, or proprietary URLs), accurately declare `allowed_in_enterprise_safe()`, and run cleanly against `aipa-detach-repo.sh --mode fork-branch`.
     - **Private (`detach`)**: Isolate into the user's private standalone repo (`scripts/aipa-detach-repo.sh --mode detach --origin <URL>`), keep all credentials exclusively in `.env` / Keychain (`.gitignore`), and warn before pushing to any shared/public remote.
   - Guide the user clearly on branch/remote state and never run `git push` without explicit confirmation.
3. **End-to-End Delivery**:
   - Run all test/lint checks, rebuild/restart the local broker service when Rust changes, and deploy updated mobile/Watch builds when paired devices are available.

## Non-Negotiable Architecture & Security Rules
1. **Security Profile Isolation (`enterprise_safe` vs `personal`)**:
   - Every user-facing feature MUST declare whether it is allowed in `enterprise_safe`.
   - Under `enterprise_safe`, external notifications MUST pass through `notifications::format_notification_message` (`Blind Push` — never leak code, prompts, filenames, paths, or repo names), filesystem paths MUST pass `security::resolve_safe_workspace`, and cloud transcription / personal trackers (`notion`) remain blocked.
2. **Human-in-the-Loop Gate**:
   - Never execute shell commands or modify workspace files silently from remote triggers without surfacing a `WAITING` interaction (`PendingInteraction`) unless explicitly scoped and approved.
3. **Zero Emojis**: Keep UI copy, logs, and documentation emoji-free.

## Verification Before Finishing Any Change
- Rust broker: `cargo test --manifest-path apps/broker-rs/Cargo.toml` and `cargo clippy --manifest-path apps/broker-rs/Cargo.toml --all-targets -- -D warnings`
- VS Code Copilot bridge: `cd extensions/vscode-aipa-bridge && npx vitest run && npx tsc --noEmit`
- Mobile & Watch: `cd apps/mobile && npx vitest run && npx tsc --noEmit`
