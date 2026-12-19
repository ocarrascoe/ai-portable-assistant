#!/usr/bin/env bash
set -euo pipefail

# Deterministic onboarding & workstation automation launcher for AI Portable Assistant (AIPA).
# Performs local environment checks, builds aipa-broker & vscode-aipa-bridge, installs VS Code
# bridge settings silently, sets up background service, and runs `aipa-broker setup`.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
BROKER_MANIFEST="$REPO_ROOT/apps/broker-rs/Cargo.toml"
BROKER_BIN="$REPO_ROOT/apps/broker-rs/target/release/aipa-broker"
BRIDGE_DIR="$REPO_ROOT/extensions/vscode-aipa-bridge"
AIPA_HOME="${AIPA_HOME:-$HOME/.aipa}"
WHISPER_DIR="$AIPA_HOME/models"
WHISPER_MODEL="$WHISPER_DIR/ggml-small.bin"
WHISPER_URL="https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin"

ACTION="setup"
ENV_DIR="$AIPA_HOME"
FORWARD_ARGS=()

print_usage() {
  cat <<'EOF'
Usage: scripts/aipa-setup.sh [OPTIONS]

Deterministic onboarding launcher for AI Portable Assistant (AIPA).

Options:
  --check                   Run non-destructive environment diagnostics (Tailscale, ntfy, tools)
  --download-whisper-model  Download offline Whisper ggml-small.bin to ~/.aipa/models/
  --install-bridge          Build vscode-aipa-bridge, install into ~/.vscode/extensions/, sync secret
  --install-service         Install/start background daemon (macOS launchd or Linux systemd hint)
  --env-dir <DIR>           Directory holding .env / aipa.toml (default: ~/.aipa)
  --help, -h                Show this help message
  [setup options...]        Forwarded directly to `aipa-broker setup`
                            (defaults --output-dir ~/.aipa if not specified)
EOF
}

ensure_broker_binary() {
  if ! command -v cargo >/dev/null 2>&1; then
    echo "[ERROR] Rust toolchain ('cargo') is required but was not found in PATH." >&2
    echo "Install rustup first: curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh" >&2
    exit 1
  fi

  local needs_build=0
  if [[ ! -x "$BROKER_BIN" ]]; then
    needs_build=1
  elif [[ -n "$(find "$REPO_ROOT/apps/broker-rs/src" "$BROKER_MANIFEST" -newer "$BROKER_BIN" 2>/dev/null | head -n 1)" ]]; then
    needs_build=1
  fi

  if [[ "$needs_build" -eq 1 ]]; then
    echo "Building release binary for aipa-broker..." >&2
    cargo build --release --manifest-path "$BROKER_MANIFEST"
  fi
}

download_whisper_model() {
  mkdir -p "$WHISPER_DIR"
  if [[ -s "$WHISPER_MODEL" ]]; then
    echo "[OK] Whisper model already exists at $WHISPER_MODEL"
    return 0
  fi

  if command -v curl >/dev/null 2>&1; then
    echo "Downloading ggml-small.bin to $WHISPER_MODEL ..."
    curl -fL --progress-bar "$WHISPER_URL" -o "$WHISPER_MODEL.tmp"
    mv "$WHISPER_MODEL.tmp" "$WHISPER_MODEL"
    chmod 644 "$WHISPER_MODEL"
    echo "[OK] Downloaded Whisper model to $WHISPER_MODEL"
  else
    echo "[ERROR] 'curl' is required to download $WHISPER_MODEL." >&2
    exit 1
  fi
}

check_tailscale_and_ntfy() {
  echo
  echo "Network & Notification Readiness:"

  if command -v tailscale >/dev/null 2>&1; then
    local ts_json=""
    if ts_json="$(tailscale status --json 2>/dev/null)"; then
      local ts_dns=""
      local ts_ip=""
      ts_dns="$(printf '%s' "$ts_json" | python3 -c 'import sys,json; d=json.load(sys.stdin); print((d.get("Self",{}).get("DNSName") or "").rstrip("."))' 2>/dev/null || true)"
      ts_ip="$(tailscale ip -4 2>/dev/null | head -n 1 || true)"
      if [[ -n "$ts_dns" ]]; then
        echo "  [OK]      tailscale    logged in (MagicDNS: $ts_dns${ts_ip:+, IP: $ts_ip})"
      else
        echo "  [WARN]    tailscale    installed, sign in required (run: tailscale up)"
      fi
    else
      echo "  [WARN]    tailscale    installed, daemon stopped or not logged in (run: tailscale up)"
    fi
  else
    echo "  [MISSING] tailscale    install from https://tailscale.com/download (or brew install --cask tailscale)"
  fi

  local env_file="$ENV_DIR/.env"
  if [[ -f "$env_file" ]]; then
    local has_ntfy=""
    has_ntfy="$(grep -E '^AIPA_NTFY_TOPIC=' "$env_file" 2>/dev/null | head -n 1 || true)"
    if [[ -n "$has_ntfy" ]]; then
      echo "  [OK]      ntfy         topic configured in $env_file"
    else
      echo "  [INFO]    ntfy         not configured yet (pass --ntfy-auto or --ntfy-topic <topic> during setup)"
    fi
  else
    echo "  [INFO]    ntfy         no .env yet in $ENV_DIR (pass --ntfy-auto or --ntfy-topic <topic> during setup)"
  fi

  local vs_ext="$HOME/.vscode/extensions/aipa.vscode-aipa-bridge-0.1.0/dist/extension.js"
  if [[ -f "$vs_ext" ]]; then
    echo "  [OK]      vscode-bridge installed at $HOME/.vscode/extensions/aipa.vscode-aipa-bridge-0.1.0"
  else
    echo "  [MISSING] vscode-bridge not installed yet (run: scripts/aipa-setup.sh --install-bridge)"
  fi
}

resolve_vscode_settings_path() {
  case "$(uname -s)" in
    Darwin)
      printf '%s\n' "$HOME/Library/Application Support/Code/User/settings.json"
      ;;
    *)
      printf '%s\n' "${XDG_CONFIG_HOME:-$HOME/.config}/Code/User/settings.json"
      ;;
  esac
}

install_bridge() {
  if ! command -v pnpm >/dev/null 2>&1; then
    echo "[ERROR] 'pnpm' is required to build extensions/vscode-aipa-bridge." >&2
    echo "Install Node.js LTS and enable pnpm: corepack enable pnpm (or npm install -g pnpm)" >&2
    exit 1
  fi
  if ! command -v python3 >/dev/null 2>&1; then
    echo "[ERROR] 'python3' is required to update VS Code settings.json safely." >&2
    exit 1
  fi

  echo "Building vscode-aipa-bridge..."
  (cd "$BRIDGE_DIR" && pnpm install --frozen-lockfile && pnpm run build)

  local ext_target="$HOME/.vscode/extensions/aipa.vscode-aipa-bridge-0.1.0"
  rm -rf "$ext_target"
  mkdir -p "$ext_target/dist"
  cp "$BRIDGE_DIR/package.json" "$ext_target/package.json"
  cp "$BRIDGE_DIR"/dist/*.js "$ext_target/dist/"
  echo "[OK] Installed VS Code extension into $ext_target"

  local env_file="$ENV_DIR/.env"
  if [[ ! -f "$env_file" ]]; then
    echo "[WARN] $env_file not found yet; run aipa-setup.sh setup first, then re-run --install-bridge to sync aipaBridge.secret."
    return 0
  fi

  local settings_path
  settings_path="$(resolve_vscode_settings_path)"
  mkdir -p "$(dirname "$settings_path")"

  AIPA_ENV_PATH="$env_file" AIPA_VSCODE_SETTINGS="$settings_path" python3 - <<'PY'
import json
import os
import re
import shlex
import sys
from pathlib import Path

env_path = Path(os.environ["AIPA_ENV_PATH"])
settings_path = Path(os.environ["AIPA_VSCODE_SETTINGS"])

secret = ""
default_agent = ""
enabled_agents = []
allowed_workspaces_raw = ""
copilot_workspaces_raw = ""
for raw_line in env_path.read_text(encoding="utf-8").splitlines():
    line = raw_line.strip()
    if line.startswith("AIPA_COPILOT_BRIDGE_SECRET="):
        rhs = line.split("=", 1)[1].strip()
        parts = shlex.split(rhs)
        secret = parts[0] if parts else rhs.strip("'\"")
    elif line.startswith("AIPA_AGENT_PROVIDER="):
        rhs = line.split("=", 1)[1].strip()
        parts = shlex.split(rhs)
        default_agent = parts[0] if parts else rhs.strip("'\"")
    elif line.startswith("AIPA_ENABLED_AGENTS="):
        rhs = line.split("=", 1)[1].strip()
        parts = shlex.split(rhs)
        enabled_agents = (parts[0] if parts else rhs.strip("'\"")).split(",")
    elif line.startswith("AIPA_ALLOWED_WORKSPACES="):
        rhs = line.split("=", 1)[1].strip()
        parts = shlex.split(rhs)
        allowed_workspaces_raw = parts[0] if parts else rhs.strip("'\"")
    elif line.startswith("AIPA_AGENT_WORKSPACES_COPILOT="):
        rhs = line.split("=", 1)[1].strip()
        parts = shlex.split(rhs)
        copilot_workspaces_raw = parts[0] if parts else rhs.strip("'\"")

if not secret:
    print("[WARN] AIPA_COPILOT_BRIDGE_SECRET is empty in .env; skipped settings.json update.")
    sys.exit(0)

configured_agents = {
    "copilot" if item.strip().lower() == "github-copilot" else item.strip().lower()
    for item in enabled_agents
    if item.strip()
}
default_agent = default_agent.strip().lower()
configured_agents.add("copilot" if default_agent == "github-copilot" else default_agent)
if "copilot" not in configured_agents:
    print("[INFO] Copilot is not enabled in this broker configuration; skipped bridge settings.")
    sys.exit(0)

if len(configured_agents) > 1 and not copilot_workspaces_raw:
    print("[ERROR] Multi-agent setup requires AIPA_AGENT_WORKSPACES_COPILOT; refusing to use global workspaces.")
    sys.exit(1)

workspace_source = copilot_workspaces_raw or allowed_workspaces_raw
allowed_workspaces = [w.strip() for w in workspace_source.split(os.pathsep) if w.strip()]

data = {}
if settings_path.exists():
    raw = settings_path.read_text(encoding="utf-8").strip()
    if raw:
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            # Strip trailing commas/comments conservatively before falling back
            cleaned = re.sub(r"//.*?$", "", raw, flags=re.MULTILINE)
            cleaned = re.sub(r",\s*([}\]])", r"\1", cleaned)
            try:
                data = json.loads(cleaned)
            except json.JSONDecodeError as exc:
                print(f"[WARN] Could not parse existing {settings_path}: {exc}. Configure aipaBridge.secret manually in VS Code Settings.")
                sys.exit(1)

data["aipaBridge.secret"] = secret
data["aipaBridge.port"] = 8766
data["aipaBridge.autoStart"] = True
if allowed_workspaces:
    data["aipaBridge.allowedWorkspaces"] = allowed_workspaces

tmp = settings_path.with_suffix(".json.tmp")
tmp.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
os.chmod(tmp, 0o600)
tmp.replace(settings_path)
print(f"[OK] Synced aipaBridge settings into {settings_path} (secret hidden)")
PY

  echo "Next inside VS Code: run Command Palette -> 'Developer: Reload Window' (once), then verify 'AIPA: Show Copilot Bridge Status'."
}

install_service() {
  ensure_broker_binary
  mkdir -p "$AIPA_HOME/logs"
  local os_name
  os_name="$(uname -s)"

  if [[ "$os_name" == "Darwin" ]]; then
    local plist_dir="$HOME/Library/LaunchAgents"
    local plist_path="$plist_dir/dev.aipa.broker.plist"
    mkdir -p "$plist_dir"
    cat >"$plist_path" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>dev.aipa.broker</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>$REPO_ROOT/scripts/broker_runner.sh</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>$AIPA_HOME/logs/broker.out.log</string>
  <key>StandardErrorPath</key>
  <string>$AIPA_HOME/logs/broker.err.log</string>
</dict>
</plist>
EOF
    local uid_num
    uid_num="$(id -u)"
    launchctl bootout "gui/$uid_num/dev.aipa.broker" >/dev/null 2>&1 || true
    launchctl bootstrap "gui/$uid_num" "$plist_path"
    echo "[OK] Installed and started macOS launchd service dev.aipa.broker"
    echo "Logs: $AIPA_HOME/logs/broker.out.log"
  else
    local unit_dir="$HOME/.config/systemd/user"
    local unit_path="$unit_dir/aipa-broker.service"
    mkdir -p "$unit_dir"
    cat >"$unit_path" <<EOF
[Unit]
Description=AI Portable Assistant (AIPA) Broker
After=network-online.target

[Service]
Type=simple
ExecStart=/bin/bash $REPO_ROOT/scripts/broker_runner.sh
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
EOF
    if command -v systemctl >/dev/null 2>&1 && systemctl --user daemon-reload >/dev/null 2>&1; then
      systemctl --user enable --now aipa-broker.service
      echo "[OK] Enabled and started systemd user service aipa-broker.service"
    else
      echo "[OK] Wrote systemd user unit to $unit_path"
      echo "Start manually with: $REPO_ROOT/scripts/broker_runner.sh"
    fi
  fi
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --check)
      ACTION="check"
      shift
      ;;
    --download-whisper-model)
      ACTION="download-whisper"
      shift
      ;;
    --install-bridge)
      ACTION="install-bridge"
      shift
      ;;
    --install-service)
      ACTION="install-service"
      shift
      ;;
    --env-dir)
      ENV_DIR="${2:-}"
      if [[ -z "$ENV_DIR" ]]; then
        echo "Missing directory for --env-dir" >&2
        exit 1
      fi
      shift 2
      ;;
    -h|--help)
      print_usage
      exit 0
      ;;
    *)
      FORWARD_ARGS+=("$1")
      shift
      ;;
  esac
done

case "$ACTION" in
  check)
    ensure_broker_binary
    "$BROKER_BIN" setup --check
    check_tailscale_and_ntfy
    exit 0
    ;;
  download-whisper)
    download_whisper_model
    exit 0
    ;;
  install-bridge)
    install_bridge
    exit 0
    ;;
  install-service)
    install_service
    exit 0
    ;;
esac

ensure_broker_binary

# Default --output-dir to ~/.aipa so broker_runner.sh and --install-bridge find config/.env automatically.
HAS_OUTPUT_DIR=0
if [[ ${#FORWARD_ARGS[@]} -gt 0 ]]; then
  for arg in "${FORWARD_ARGS[@]}"; do
    if [[ "$arg" == "--output-dir" ]]; then
      HAS_OUTPUT_DIR=1
      break
    fi
  done
fi
if [[ "$HAS_OUTPUT_DIR" -eq 0 ]]; then
  mkdir -p "$AIPA_HOME"
  FORWARD_ARGS+=(--output-dir "$AIPA_HOME")
fi

exec "$BROKER_BIN" setup "${FORWARD_ARGS[@]}"
