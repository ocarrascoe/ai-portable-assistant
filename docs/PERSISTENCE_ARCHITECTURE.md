# Persistence Architecture Guide (Optional & Generic)

This document offers **generic recommendations** for storing state when you build custom modules on top of **AI Portable Assistant (`AIPA`)**. No database is required out of the box, and the final architecture choice always rests with you.

---

## Decision Matrix: Three Persistence Tiers

| Tier | Where it lives | Best suited for | Trade-offs |
| :--- | :--- | :--- | :--- |
| **1. Client Cache & Offline Queue** | Device storage (Swift/iOS, Watch, or mobile sandbox) | Fast UI rendering, recent snapshots, temporary drafts, offline mutations pending upload | Small footprint; never treat as the sole source of truth if losing the device would lose important history |
| **2. Host Local Files (JSON / SQLite)** | Host `state_dir` (e.g., `~/.aipa/`, mode `0700` / files `0600`) | Simple key-value settings, annotations, single-module prototypes, small datasets | Zero extra infrastructure; atomic temp-write + rename keeps corruption rare, but cross-module analytics and concurrent writes are harder |
| **3. Self-Hosted Database (e.g., Postgres)** | Optional host container or local service configured via `AIPA_DATABASE_URL` | Long-term history across devices, relational integrity, shared cross-module queries, automated backups | Adds one local service to run and back up; keep it optional so minimal setups stay lightweight |

### Rule of Thumb
- Keep **secrets, pairing tokens, and TLS keys** strictly outside app databases (use OS Keychain, VS Code SecretStorage, or `.env` with mode `0600`).
- Keep **ephemeral UI state and caches** on the client so screens load immediately and storage stays bounded.
- If a custom module records **irreplaceable long-term user data** or needs **multi-device consistency**, persist the canonical copy on your always-on host (local file or database) rather than only on the phone.

---

## Optional Database Wiring (`AIPA_DATABASE_URL`)

The broker configuration reserves an optional `AIPA_DATABASE_URL` environment variable (empty by default):

- **When unset**: The broker stays purely file-based with zero database dependency or startup overhead.
- **When set**: Custom `ExtensionModule` implementations can lazily open a single shared connection pool on first use, run versioned SQL migrations once on connect, and fall back gracefully if the database is temporarily unavailable.
- **Isolation**: Use a dedicated database and least-privilege role per assistant instance. Never share credentials across unrelated apps or bind the database port to public interfaces (loopback or private Docker network only).
- **Secrets hygiene**: Store `AIPA_DATABASE_URL` only in `.env` (`chmod 600`) or your OS secret manager — never commit it to Git or embed it in mobile binaries.

---

## Offline-First Sync Pattern

Mobile and wearable clients often lose connectivity to the home host. A reliable pattern for stateful custom modules is:

1. **Optimistic local apply**: Save the mutation immediately into a lightweight client-side cache and update the UI right away.
2. **Persistent FIFO queue**: Append a compact mutation record with a stable client-generated ID (e.g., UUID or deterministic `external_id`) to a persistent local queue.
3. **Idempotent host endpoint (`/sync`)**: Expose a batch sync route behind `verify_token`. Upsert each item using its client ID (`ON CONFLICT (external_id) DO UPDATE`) so retries after timeouts or reconnects never duplicate rows.
4. **Compact acknowledgment**: Return accepted IDs and canonical server timestamps/summaries; the client drops only acknowledged items from the queue.
5. **Bounded cache**: Prune old synced history from the mobile device once confirmed on the host, keeping recent windows for instant offline display.

---

## Privacy & Profile Boundaries

- Respect `allowed_in_enterprise_safe()`: modules storing personal data should return `false` so they are never mounted under `enterprise_safe`.
- Support an explicit privacy flag (e.g., `is_private`) for sensitive entries, gating reads behind biometric auth (`BiometricGateView`) and excluding them from compact agent summaries unless explicitly requested.
- When exposing cross-module summaries to an AI agent, generate small structured digests rather than dumping raw tables or private notes.

---

## Backups & Portability

- For **host files**: back up your `state_dir` periodically with encrypted host backups (exclude caches and temp files).
- For **Postgres**: schedule periodic `pg_dump` snapshots to an encrypted local or private backup location, and test a restore occasionally.
- **Schema evolution**: keep forward-only numbered migrations in your module or broker directory so spinning up a replacement host is repeatable.

---

## What You Decide

- Staying 100% file-based is completely valid for agent orchestration and lightweight workflows.
- Adding SQLite or Postgres (or reusing an existing database server) is optional and should be decided per module based on backup needs, query complexity, and how much data you expect to keep.
