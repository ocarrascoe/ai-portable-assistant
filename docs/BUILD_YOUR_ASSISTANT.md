# Build Your Own Assistant (`AI Portable Assistant / AIPA` Extension Guide)

This guide instructs both developers and connected AI coding agents (`GitHub Copilot`, `Antigravity`) on how to customize **AI Portable Assistant (`AIPA`)** cleanly after onboarding — with zero manual wiring required from the user.

## Step 0: Public vs. Private Visibility & Repository Strategy
Before creating or committing any new feature/module, clarify the visibility scope with the user:

### 1. Public / Upstreamable (`fork-branch`)
Choose this when building reusable improvements, bugfixes, themes, or vendor-neutral capabilities you want to share as PRs or keep synced with upstream:
- **Rules**: Zero personal names, static private IPs, private hostnames, personal tool names, or hardcoded local paths; accurately declare `allowed_in_enterprise_safe()`.
- **Git command** (agent prepares on confirmation):
  ```bash
  bash scripts/aipa-detach-repo.sh --mode fork-branch --origin <your-fork-url> --branch feat/my-module
  ```

### 2. Private / Standalone Repository (`detach`)
Choose this when adding company-internal integrations, personal automations, or private workflows you will not publish upstream:
- **Rules**: Keep secrets strictly in `.env` / Keychain (`.gitignore`), protect all custom routes behind `verify_token`, and confirm `origin` points to your private repository before pushing.
- **Git command** (agent prepares on confirmation):
  ```bash
  bash scripts/aipa-detach-repo.sh --mode detach --origin <your-private-repo-url> [--fresh-history]
  ```

## Step 1: Zero-Manual-Setup Discovery Workflow (Agent Contract)
After onboarding, when the user asks to add a capability or customize their assistant:
1. Run a short discovery interview (at most 3 concrete questions):
   - Goal and expected behavior
   - Whether the feature is **Public (reusable/upstream)** or **Private (personal/company-only)**
   - Allowed profile scope (`enterprise_safe` vs `personal`)
2. Never make the user manually edit code, register modules, or run build commands — the agent implements the module end-to-end, verifies tests/linters, rebuilds/restarts the broker, and deploys to paired devices when applicable.

## Step 2: Adding a Rust Backend Module (`ExtensionModule`)
1. Create `apps/broker-rs/src/extensions/<module_name>.rs` implementing `crate::extensions::ExtensionModule`:
   - `id(&self) -> &'static str` (lowercase `[a-z0-9-]`, e.g. `"ci-monitor"`).
   - `allowed_in_enterprise_safe(&self) -> bool` (`false` if personal-only).
   - `router(&self, state: Arc<AppState>) -> Router<Arc<AppState>>` (mounted automatically at `/v1/ext/<id>/*` inside the authenticated router).
2. Register the module inside `apps/broker-rs/src/extensions/mod.rs::default_extensions()`.
3. `GET /v1/capabilities` will automatically expose `<id>` in `capabilities.extensions` when allowed by the active security profile.
4. Add integration tests in `apps/broker-rs/tests/` verifying `401` unauthenticated access and profile isolation (`404` when `!allowed_in_enterprise_safe()` under `enterprise_safe`).

## Step 3: Adding a Mobile View (`apps/mobile`)
1. Create a focused React Native component in `apps/mobile/src/extensions/<ModuleName>View.tsx` accepting `{ theme, client, capabilities, activeProfile }`.
2. Register it in `apps/mobile/src/extensions/registry.ts` inside `CUSTOM_MODULES` with matching `id`.
3. `App.tsx` automatically renders enabled extension modules returned in `capabilities.extensions` without altering onboarding or authentication flows.
4. Keep UI copy clean (zero emojis), validate broker responses with `zod`, cover logic in `apps/mobile/tests/`, and re-verify before wrapping up.

## Step 4: Persistence Options (Optional)
If your custom module needs durable history beyond local client cache or simple JSON files, see [docs/PERSISTENCE_ARCHITECTURE.md](PERSISTENCE_ARCHITECTURE.md) for generic recommendations on local files vs optional self-hosted Postgres (`AIPA_DATABASE_URL`) and offline-first `/sync` queues. The final choice is always yours.
