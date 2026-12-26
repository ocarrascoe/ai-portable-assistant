# FAQ & Troubleshooting

Battle-tested answers to the issues most likely to come up when setting up and running **AI Portable Assistant (AIPA)**.

---

## 1. How do I keep my Mac/PC awake with minimal power so the broker stays online?

The broker runs locally on your computer, so it cannot respond while the machine is sleeping.

- **macOS (built-in)**: `scripts/broker_runner.sh` automatically launches `aipa-broker` under `caffeinate -s -i`, which keeps the system awake while allowing the display to turn off.
- **macOS (plugged in, display off in 5 min, disks/system awake)**:
  ```bash
  sudo pmset -c sleep 0 disksleep 0 displaysleep 5
  ```
  *(To restore defaults later: `sudo pmset -c sleep 1 disksleep 10 displaysleep 10`.)*
- **macOS laptop with lid closed**: macOS sleeps on lid close unless connected to power + external display, or using a tool like **Amphetamine** (set to allow system sleep on battery).
- **Windows (plugged in, screen off in 5 min)**:
  ```powershell
  powercfg /change standby-timeout-ac 0
  powercfg /change disk-timeout-ac 0
  powercfg /change monitor-timeout-ac 5
  ```

---

## 2. iOS says the app is "no longer available" after 7 days

Free Apple Developer signing expires every 7 days. Re-deploy from your Mac:

```bash
export PATH="/opt/homebrew/bin:$PATH"
AIPA_APP_NAME="MyAssistant" bash scripts/deploy_apple_native.sh \
  --team-id YOUR_TEAM_ID --configuration Release --devices iphone --skip-tests
```

If Xcode complains about an expired provisioning profile, remove the old profile in `~/Library/MobileDevice/Provisioning Profiles/` (or Xcode Settings -> Accounts -> Download Manual Profiles) and re-run with automatic provisioning updates.

---

## 3. Where do I copy my `aipa://pair` URI?

On macOS:

```bash
cat ~/.aipa/pairing.uri | pbcopy
```

Verify Tailscale HTTPS is publishing your local broker (use `serve`, **not** public `funnel` for private workspaces):

```bash
tailscale serve --bg http://127.0.0.1:8765
```

---

## 4. Push notifications (`ntfy`) are not arriving

1. Check your configured topic on the Mac:
   ```bash
   grep NTFY_TOPIC ~/.aipa/.env
   ```
2. Open the **ntfy** app on your phone, unsubscribe from the old topic, and subscribe to the exact topic printed above.
3. Run **Send test push** from **Settings** inside AIPA.
4. Note: with free Apple signing, real background push alerts arrive via the **ntfy** app icon. The red badge on the **AIPA** app icon updates when AIPA opens or refreshes in the foreground.

---

## 5. `cargo: command not found` when rebuilding `apps/broker-rs`

Non-login shells may not include Rust in `PATH`:

- **Homebrew `rustup` (macOS)**:
  ```bash
  export PATH="/opt/homebrew/opt/rustup/bin:/opt/homebrew/bin:$PATH"
  ```
- **Official `rustup` installer**:
  ```bash
  export PATH="$HOME/.cargo/bin:$PATH"
  ```

---

## 6. How do I check if the broker is healthy or restart it?

```bash
# Health check
curl -sS http://127.0.0.1:8765/health

# Rebuild release binary
cd apps/broker-rs && cargo build --release

# Restart macOS launchd service (replace label with your plist label)
launchctl kickstart -k gui/$(id -u)/com.aipa.broker
```

---

## 7. Long messages show `<truncated N bytes>`

Antigravity truncates long responses in its compact `transcript.jsonl` log and stores the complete text in `transcript_full.jsonl`. Ensure your broker is rebuilt with the latest `apps/broker-rs/src/session_extras.rs`, which automatically prefers `transcript_full.jsonl`.

---

## 8. Which mobile client should I use: `apps/apple/` or `apps/mobile/`?

- **`apps/apple/` (Swift 6 / SwiftUI)** is the primary client for **iPhone, iPad, and Apple Watch** (native scroll/swipes, Face ID gate, Dynamic Island, Live Activity, screen-awake long voice recording, chunked audio transcription).
- **`apps/mobile/` (Expo / React Native)** is kept in maintenance mode for cross-platform reference.

---

## 9. How do I prevent pushing my private changes to the public template?

Either detach into your own repo or disable pushes to `upstream`:

```bash
# Keep pulling updates from upstream, never push to it
git remote set-url --push upstream no_push

# Or fully detach into a private repo
bash scripts/aipa-detach-repo.sh --mode detach --origin <YOUR_PRIVATE_REPO_URL>
```
