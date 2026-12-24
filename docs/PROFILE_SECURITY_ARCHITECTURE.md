# Profile security architecture

Status: partially implemented. Profiles are not an isolation boundary and must not
be relied on to separate corporate and personal data.

## Goal

One assistant can connect to multiple explicitly chosen corporate or personal profiles.
The user starts with one profile and is guided through the additional configuration
only when adding another. Agent vendors are not assigned a fixed classification.

## Boundaries

- Each profile requires a separately configured broker, authentication secret,
  approval devices, tracker, allowed workspaces and storage directory. Brokers
  must not share credentials, state directories, bridge endpoints or data stores.
- Per-profile configuration must be enforced by the broker, not just displayed in
  the client. A profile label must not be treated as evidence of account ownership
  or organizational approval.
- On switching, clients must cancel or disregard pending work from the previous
  profile, clear all displayed session and tracker state, reconnect with the new
  credentials, and synchronize only that profile to the watch. Failure must not
  silently fall back to another profile.
- Tracker dispatch, attachments, annotations, transcripts and approvals must be
  scoped to the selected broker and validated server-side. Tracker text is
  untrusted, even when it comes from a corporate integration.
- Current global paths and provider-owned histories must be audited and moved to
  explicitly configured per-profile storage before claiming broker separation.
  Migration must not silently copy existing data between profiles.

## Encryption and limitations

Use operating-system managed encryption for data at rest: FileVault on macOS and
the platform's data-protection and Keychain facilities on Apple devices, subject to
the organization's device policy. TLS protects supported remote connections in
transit. Neither FileVault nor a client profile isolates a running process from
another process with access to the same unlocked OS user. Data may be transmitted
to the configured agent provider, tracker or notification service, and backups
and exported files need separate consideration. Never promise that a profile
prevents all leaks.

For a stronger boundary, use separately managed OS users or devices and controls
approved for the organization's environment. FileVault status, mobile device
management, account authorization, cloud processing, and the suitability of
third-party integrations cannot be inferred from this application.

## Implementation and acceptance

1. Route tracker quick actions through the broker's authorized dispatch path;
   reject unknown actions and preserve untrusted-data handling.
2. Stop the broker before revoking a device: the state lock prevents the CLI
   from revoking while a compatible broker is running. Revocation does not rotate
   the shared API credential, and older broker versions do not honor the lock.
3. Implement independent broker configuration and per-profile storage, with
   fail-closed migration and explicit account/workspace selection.
4. Update both mobile and native Apple onboarding and switching, including watch
   synchronization, to describe actual guarantees and external data flows.
5. Test cross-profile access, asynchronous switches, device revocation,
   tracker actions, storage paths, credential handling and migration. Verify on
   representative devices before any deployment.

## Current storage implementation

New setup bundles place the audit log, approval and notification state, model
choices, annotations and attachments in `.aipa-state`
under the selected output directory. The directory is created with owner-only
permissions on Unix. Each intended profile needs a different setup output
directory, broker port, bridge endpoint and credentials. Existing configurations
without `state_dir` retain their previous paths; no data is copied automatically.
Setup refuses an existing `aipa.toml`, `.env` or nonempty `.aipa-state`; select a new
output directory rather than overwriting or silently reusing profile state.

`state_dir` can also be set to an existing absolute directory in `aipa.toml` or
with `AIPA_STATE_DIR`; the audit log must be in that directory. This option does
not verify that other brokers, workspaces, tracker accounts or providers use
different resources. Antigravity's own history and daemon remain outside the
broker's state directory, as do local roadmap files in the chosen workspaces.
The mobile and native clients discard many in-flight results on profile switches.
Mobile voice history, quick prompts and pins, and native quick prompts are scoped
to a profile. Existing unscoped entries are not migrated. New mobile identities
are random and both clients reject obvious reuse of broker URLs or API tokens
when pairing; these checks cannot detect DNS aliases, shared underlying brokers,
accounts, workspaces, services or provider histories. Existing profiles are not
automatically audited or migrated. Removing and recreating a profile also creates
a new identity; old scoped data is not automatically transferred.

Push notification delivery is not isolated by the active profile. Previously
registered tokens can remain registered, and the OS may display notifications
from an inactive broker. Mobile notification taps only open a chat when the
payload identifies the active profile; current broker payloads may not include
that identifier, requiring the chat to be opened manually.

The watch rejects out-of-order synchronization and messages from a different
phone sync source. Legacy unordered sync messages and previously saved
credentials without a sync source are ignored; the phone must send a new ordered
sync before the watch can connect. A phone reinstall that changes the source can therefore require
explicit watch reset and pairing; a disconnected watch cannot be cleared remotely
until it reconnects. A complete recovery flow and device-level validation remain
outstanding.

Setup defaults to a shared Copilot bridge endpoint. The optional
`--copilot-bridge-port` selects a different loopback endpoint for the broker.
The VS Code extension can run multiple loopback endpoints with separately
scoped secrets and non-overlapping workspace roots, but they share one VS Code
process and Copilot account; they are not an OS or provider-account boundary.
Multi-endpoint mode requires local confirmation and disables remote commands.
The profile runner can start a selected bundle with a minimal inherited
environment, but it does not install a service, isolate the OS user or verify
external resources. Its `.env` is trusted shell code. Different broker ports
also need distinct authorized remote HTTPS endpoints; default Tailscale Serve
pairing URLs otherwise collide.
The broker setup does not configure the extension or start independent services.
Service and VS Code installer helpers still modify global configuration and
must not be used to configure a second profile. A loopback integration test
exercises two broker routers and simulated bridges with separate credentials,
workspaces and sessions; this does not validate real providers or independent
services. Some asynchronous paths and real-device behavior remain unverified.
Do not use these partially implemented profiles to mix corporate and personal
work.
