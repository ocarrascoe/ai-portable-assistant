#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BROKER_BIN="${AIPA_BROKER_BIN:-$REPO_ROOT/apps/broker-rs/target/release/aipa-broker}"
CONFIG_DIR="${AIPA_CONFIG_DIR:-$HOME/.aipa}"

export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:${PATH:-}"

mkdir -p "$CONFIG_DIR/logs"

if [[ -f "$CONFIG_DIR/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$CONFIG_DIR/.env"
  set +a
fi

if [[ -f "$CONFIG_DIR/aipa.toml" ]]; then
  export AIPA_CONFIG="$CONFIG_DIR/aipa.toml"
fi

export AIPA_AUDIT_LOG_PATH="${AIPA_AUDIT_LOG_PATH:-$CONFIG_DIR/logs/audit.jsonl}"

if [[ ! -x "$BROKER_BIN" ]]; then
  echo "aipa-broker binary not found or not executable: $BROKER_BIN" >&2
  exit 1
fi

exec caffeinate -s -i "$BROKER_BIN" serve
