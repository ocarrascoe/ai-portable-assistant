# Monorepo Architecture — AI Portable Assistant (AIPA)

AIPA follows a **broker-first, multi-client monorepo** architecture. All workstation security boundaries, OS sandboxes, Ed25519 approval verification, Whisper offline STT, and agent/tracker integrations live inside the Rust broker (`apps/broker-rs`). Native clients remain thin, fast, and strictly typed against the broker's HTTP + SSE contract.

## Directory Layout

| Path | Stack | Status | Responsibility |
| :--- | :--- | :--- | :--- |
| `apps/broker-rs/` | Rust (Axum + Tokio + Rustls) | Active | Workstation broker: auth, Ed25519 verification, SSE stream, Whisper STT, agents, trackers, modular extensions (`/v1/ext/*`). |
| `apps/apple/` | Swift 6 + SwiftUI + CryptoKit (`AipaCore` SwiftPM) | Active | 100% native Apple client for **iPhone (iOS)**, **iPad (iPadOS)**, and **Apple Watch (watchOS)** with `WatchConnectivity`, native `.swipeActions`, Face ID / Touch ID, and `AVSpeechSynthesizer`. |
| `apps/android/` | Kotlin + Jetpack Compose + Wear OS | Planned (`AIPA-01`) | Future native Android phone, tablet, and Wear OS client sharing the exact `/v1/*` broker contract. |
| `apps/flutter/` | Dart + Flutter | Planned (`AIPA-10`) | Optional cross-platform community client sharing the exact `/v1/*` broker contract. |
| `extensions/vscode-aipa-bridge/` | TypeScript (VS Code Extension) | Active | Local authenticated bridge for GitHub Copilot with macOS Seatbelt confinement. |
| `apps/mobile/` | Legacy Expo / React Native | Deprecated | Previous React Native client kept temporarily during native Swift verification before retirement. |

## Core Contract Between Broker and Clients

Every client (Swift today, Kotlin/Flutter in the future) implements the same narrow contract:
1. **Transport**: HTTPS (`https://`) required for all non-loopback connections (e.g. Tailscale Serve or LAN TLS). Loopback `http://localhost`, `http://127.0.0.1`, and `http://::1` are allowed for local testing.
2. **Authentication**: `X-Aipa-Token` + `X-Device-Id` stored in platform secure storage (Apple Keychain / Android Keystore).
3. **Approval Proofs**: Per-profile hardware-gated Ed25519 signing (`CryptoKit` on Apple) over canonical challenge payloads before executing remote actions.
4. **Live Sync**: `/v1/state/stream` SSE with exponential backoff auto-reconnect + foreground smart polling.
5. **Modular Extensions**: Clients query `GET /v1/capabilities` (`extensions: [...]`) and dynamically mount only enabled, profile-permitted modules.

## Building the Native Apple Client

```bash
# 1. Run shared SwiftPM unit tests
cd apps/apple/Packages/AipaCore && swift test

# 2. Generate Xcode project and build/install for iPhone
AIPA_APP_NAME="AIPA" bash scripts/deploy_apple_native.sh --team-id <TEAM_ID> --configuration Release --devices iphone
```
