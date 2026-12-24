#!/usr/bin/env bash
set -euo pipefail

export PATH="/opt/homebrew/bin:$PATH"

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APPLE_DIR="$ROOT_DIR/apps/apple"
CORE_DIR="$APPLE_DIR/Packages/AipaCore"
PROJECT_PATH="$APPLE_DIR/AIPA.xcodeproj"
DERIVED_DATA="${DERIVED_DATA:-$HOME/Library/Developer/Xcode/DerivedData/AIPA-Native}"

TEAM_ID="${AIPA_TEAM_ID:-}"
CONFIGURATION="${AIPA_CONFIGURATION:-Release}"
APP_NAME="${AIPA_APP_NAME:-AIPA}"
DEVICES="iphone"
SKIP_TESTS=0
INSTALL_DEVICE=1

while [[ $# -gt 0 ]]; do
  case "$1" in
    --team-id) TEAM_ID="$2"; shift 2 ;;
    --configuration) CONFIGURATION="$2"; shift 2 ;;
    --app-name) APP_NAME="$2"; shift 2 ;;
    --devices) DEVICES="$2"; shift 2 ;;
    --skip-tests) SKIP_TESTS=1; shift ;;
    --build-only) INSTALL_DEVICE=0; shift ;;
    *) echo "Unknown flag: $1" >&2; exit 2 ;;
  esac
done

if [[ "$SKIP_TESTS" -eq 0 ]]; then
  echo "[1/4] Running AipaCore and WatchSyncOrdering Swift tests..."
  (cd "$CORE_DIR" && swift test)
  WATCH_TEST_BIN="$(mktemp "${TMPDIR:-/tmp}/aipa-watch-sync-tests.XXXXXX")"
  trap 'rm -f "$WATCH_TEST_BIN"' EXIT
  swiftc \
    "$APPLE_DIR/WatchApp/WatchConfigStore.swift" \
    "$APPLE_DIR/WatchApp/WatchTheme.swift" \
    "$APPLE_DIR/Tests/WatchSyncOrderingTests.swift" \
    -o "$WATCH_TEST_BIN"
  "$WATCH_TEST_BIN"
  rm -f "$WATCH_TEST_BIN"
  trap - EXIT
fi

echo "[2/4] Generating Xcode project via XcodeGen..."
(cd "$APPLE_DIR" && xcodegen generate)

BUILD_ARGS=(
  -project "$PROJECT_PATH"
  -scheme AIPA
  -configuration "$CONFIGURATION"
  -derivedDataPath "$DERIVED_DATA"
  "AIPA_APP_NAME=$APP_NAME"
)

if [[ -n "$TEAM_ID" ]]; then
  BUILD_ARGS+=(
    "DEVELOPMENT_TEAM=$TEAM_ID"
    "CODE_SIGN_STYLE=Automatic"
    -allowProvisioningUpdates
  )
else
  BUILD_ARGS+=(
    "CODE_SIGNING_ALLOWED=NO"
  )
fi

if [[ "$DEVICES" == "generic" || "$INSTALL_DEVICE" -eq 0 ]]; then
  BUILD_ARGS+=(-destination "generic/platform=iOS")
else
  UDID="$(xcrun devicectl list devices 2>/dev/null | awk '/iPhone/ && /connected|available/ {for (i=1;i<=NF;i++) if ($i ~ /^[0-9A-F]{8}-[0-9A-F]{16}$/) {print $i; exit}}')"
  if [[ -z "$UDID" ]]; then
    echo "No connected iPhone found; falling back to generic/platform=iOS build." >&2
    BUILD_ARGS+=(-destination "generic/platform=iOS")
    INSTALL_DEVICE=0
  else
    BUILD_ARGS+=(-destination "id=$UDID")
  fi
fi

echo "[3/4] Building AIPA ($CONFIGURATION, name=$APP_NAME)..."
xcodebuild "${BUILD_ARGS[@]}" build

APP_BUNDLE="$DERIVED_DATA/Build/Products/${CONFIGURATION}-iphoneos/AIPA.app"
if [[ "$INSTALL_DEVICE" -eq 1 && -d "$APP_BUNDLE" && -n "${UDID:-}" ]]; then
  echo "[4/4] Installing $APP_BUNDLE onto device $UDID..."
  xcrun devicectl device install app --device "$UDID" "$APP_BUNDLE"
else
  echo "[4/4] Build complete (device install skipped): $APP_BUNDLE"
fi
