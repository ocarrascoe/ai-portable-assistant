#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MOBILE_DIR="$ROOT_DIR/apps/mobile"
IOS_DIR="$MOBILE_DIR/ios"
WORKSPACE="$IOS_DIR/AIPortableAssistant.xcworkspace"
PBXPROJ="$IOS_DIR/AIPortableAssistant.xcodeproj/project.pbxproj"
DERIVED_DIR="${AIPA_DERIVED_DATA:-$HOME/.aipa/xcode-derived-core}"
LOG_DIR="$HOME/.aipa/logs"

if [[ -d "/opt/homebrew/bin" ]]; then
  export PATH="/opt/homebrew/bin:$PATH"
fi
unset GEM_HOME GEM_PATH RUBYOPT RUBYLIB || true

if [[ -d "$HOME/.nvm/versions/node" ]]; then
  NODE22_BIN="$(find "$HOME/.nvm/versions/node" -maxdepth 2 -name bin -type d | grep -E 'v2[2-9]|v[3-9][0-9]' | sort -V | tail -n 1 || true)"
  if [[ -n "${NODE22_BIN:-}" ]]; then
    export PATH="$NODE22_BIN:$PATH"
  fi
fi

PROFILE="${AIPA_IOS_PROFILE:-free}"
CONFIGURATION="Release"
PREBUILD_MODE="auto"
DRY_RUN="0"
BUILD_ONLY="0"
BUNDLE_ID="${AIPA_IOS_BUNDLE_ID:-}"
TEAM_ID="${AIPA_APPLE_TEAM_ID:-}"
DEVICES_SPEC="${AIPA_DEVICES:-iphone,ipad,watch}"

while [[ "$#" -gt 0 ]]; do
  case "$1" in
    --profile) PROFILE="${2:-free}"; shift 2 ;;
    --profile=*) PROFILE="${1#*=}"; shift ;;
    --bundle-id) BUNDLE_ID="${2:-}"; shift 2 ;;
    --bundle-id=*) BUNDLE_ID="${1#*=}"; shift ;;
    --team-id) TEAM_ID="${2:-}"; shift 2 ;;
    --team-id=*) TEAM_ID="${1#*=}"; shift ;;
    --devices) DEVICES_SPEC="${2:-iphone,ipad,watch}"; shift 2 ;;
    --devices=*) DEVICES_SPEC="${1#*=}"; shift ;;
    --no-ipad) DEVICES_SPEC="${DEVICES_SPEC//ipad/}"; shift ;;
    --no-watch) DEVICES_SPEC="${DEVICES_SPEC//watch/}"; shift ;;
    --configuration) CONFIGURATION="${2:-Release}"; shift 2 ;;
    --configuration=*) CONFIGURATION="${1#*=}"; shift ;;
    --clean) PREBUILD_MODE="clean"; shift ;;
    --prebuild) PREBUILD_MODE="force"; shift ;;
    --skip-prebuild) PREBUILD_MODE="skip"; shift ;;
    --dry-run) DRY_RUN="1"; shift ;;
    --build-only) BUILD_ONLY="1"; shift ;;
    *)
      echo "Uso: bash scripts/deploy_apple_devices.sh [--profile free|full] [--devices iphone,ipad,watch] [--no-ipad] [--no-watch] [--bundle-id <id>] [--team-id <team>] [--configuration Release|Debug] [--clean|--prebuild|--skip-prebuild] [--build-only] [--dry-run]"
      exit 1
      ;;
  esac
done

INCLUDE_IPHONE=0
INCLUDE_IPAD=0
INCLUDE_WATCH=0
LOWER_DEVICES="$(printf '%s' "$DEVICES_SPEC" | tr '[:upper:]' '[:lower:]')"
[[ "$LOWER_DEVICES" == *iphone* ]] && INCLUDE_IPHONE=1
[[ "$LOWER_DEVICES" == *ipad* ]] && INCLUDE_IPAD=1
[[ "$LOWER_DEVICES" == *watch* ]] && INCLUDE_WATCH=1

if [[ "$INCLUDE_IPHONE" -eq 0 && "$INCLUDE_IPAD" -eq 0 && "$INCLUDE_WATCH" -eq 0 ]]; then
  echo "[AIPA Deploy] Error: debes incluir al menos un dispositivo en --devices (iphone,ipad,watch)." >&2
  exit 1
fi

export AIPA_SUPPORTS_TABLET="$INCLUDE_IPAD"
export AIPA_INCLUDE_WATCH="$INCLUDE_WATCH"

export AIPA_IOS_PROFILE="$PROFILE"
if [[ -n "$BUNDLE_ID" ]]; then
  export AIPA_IOS_BUNDLE_ID="$BUNDLE_ID"
fi
if [[ -n "$TEAM_ID" ]]; then
  export AIPA_APPLE_TEAM_ID="$TEAM_ID"
fi

mkdir -p "$LOG_DIR" "$DERIVED_DIR"

if [[ "$PREBUILD_MODE" = "auto" ]]; then
  if [[ ! -d "$WORKSPACE" ]] || [[ ! -f "$PBXPROJ" ]]; then
    PREBUILD_MODE="clean"
  elif [[ -n "$BUNDLE_ID" ]] && ! grep -q "$BUNDLE_ID" "$PBXPROJ" 2>/dev/null; then
    PREBUILD_MODE="clean"
  fi
fi

cd "$MOBILE_DIR"
if [[ "$PREBUILD_MODE" = "clean" ]]; then
  echo "[AIPA Deploy] Ejecutando expo prebuild --clean --platform ios (profile=$PROFILE)..."
  CI=1 npx expo prebuild --platform ios --clean
elif [[ "$PREBUILD_MODE" = "force" ]]; then
  echo "[AIPA Deploy] Ejecutando expo prebuild --platform ios (profile=$PROFILE)..."
  CI=1 npx expo prebuild --platform ios
fi

echo "[AIPA Deploy] Verificando sintaxis Swift (Watch y WatchBridge)..."
xcrun -sdk watchsimulator swiftc -target arm64-apple-watchos10.0-simulator -typecheck "$MOBILE_DIR"/targets/watch/*.swift
xcrun -sdk iphoneos swiftc -target arm64-apple-ios16.4 -parse "$MOBILE_DIR"/modules/watch-bridge/ios/*.swift

DEVICE_JSON="$LOG_DIR/aipa_devicectl_devices.json"
xcrun devicectl list devices --json-output "$DEVICE_JSON" >/dev/null 2>&1 || true

TARGETS_SUMMARY="$(python3 - "$DEVICE_JSON" "$INCLUDE_IPHONE" "$INCLUDE_IPAD" "$INCLUDE_WATCH" <<'PY'
import json, sys
path, inc_iphone, inc_ipad, inc_watch = sys.argv[1], sys.argv[2] == "1", sys.argv[3] == "1", sys.argv[4] == "1"
try:
    data = json.load(open(path))
except Exception:
    print("")
    sys.exit(0)
rows = []
for dev in data.get("result", {}).get("devices", []):
    hw = dev.get("hardwareProperties", {}) or {}
    props = dev.get("deviceProperties", {}) or {}
    conn = dev.get("connectionProperties", {}) or {}
    plat = hw.get("platform")
    dev_class = str(hw.get("deviceClass") or "").lower()
    if plat not in ("iOS", "watchOS") or hw.get("reality") != "physical":
        continue
    if plat == "iOS":
        if dev_class == "ipad" and not inc_ipad:
            continue
        if dev_class != "ipad" and not inc_iphone:
            continue
    if plat == "watchOS" and not inc_watch:
        continue
    rows.append(
        f"{plat}|{dev.get('identifier','')}|{props.get('name', plat)}|{hw.get('udid','')}|{conn.get('tunnelState','unknown')}|{props.get('developerModeStatus','unknown')}"
    )
print("\n".join(rows))
PY
)"

echo "[AIPA Deploy] Perfil=$PROFILE | Config=$CONFIGURATION | Targets(iPhone=$INCLUDE_IPHONE,iPad=$INCLUDE_IPAD,Watch=$INCLUDE_WATCH) | Dispositivos fisicos:"
if [[ -n "$TARGETS_SUMMARY" ]]; then
  echo "$TARGETS_SUMMARY" | sed 's/^/  - /'
else
  echo "  (ningun dispositivo fisico iOS/watchOS detectado en devicectl)"
fi

if [[ "$DRY_RUN" = "1" ]]; then
  echo "[AIPA Deploy] Dry-run completado."
  exit 0
fi

if [[ ! -d "$WORKSPACE" ]]; then
  FOUND_WS="$(find "$IOS_DIR" -maxdepth 1 -name '*.xcworkspace' -type d 2>/dev/null | head -n 1 || true)"
  if [[ -n "$FOUND_WS" ]]; then
    WORKSPACE="$FOUND_WS"
  else
    echo "[AIPA Deploy] Error: no existe $WORKSPACE"
    exit 1
  fi
fi

TEAM_ARG=()
if [[ -n "$TEAM_ID" ]]; then
  TEAM_ARG=(DEVELOPMENT_TEAM="$TEAM_ID")
fi

if [[ "$INCLUDE_WATCH" -eq 1 ]]; then
  WATCH_DEST="generic/platform=watchOS"
  WATCH_UDID="$(printf '%s\n' "$TARGETS_SUMMARY" | awk -F'|' '$1 == "watchOS" && $4 != "" && $5 == "connected" && $6 == "enabled" { print $4; exit }')"
  if [[ -n "${WATCH_UDID:-}" ]]; then
    WATCH_DEST="id=$WATCH_UDID"
  fi

  echo "[AIPA Deploy] Compilando AipaWatch ($CONFIGURATION, dest=$WATCH_DEST)..."
  xcodebuild \
    -workspace "$WORKSPACE" \
    -scheme "AipaWatch" \
    -configuration "$CONFIGURATION" \
    -destination "$WATCH_DEST" \
    -derivedDataPath "$DERIVED_DIR" \
    -allowProvisioningUpdates \
    ${TEAM_ARG[@]+"${TEAM_ARG[@]}"} \
    build || echo "[AIPA Deploy] Aviso: pre-compilacion directa de AipaWatch omitida; AIPortableAssistant compila e incrusta AipaWatch."
fi

BUILD_DEST="generic/platform=iOS"
FIRST_CONNECTED_UDID="$(printf '%s\n' "$TARGETS_SUMMARY" | awk -F'|' '$1 == "iOS" && $4 != "" && $5 == "connected" && $6 == "enabled" { print $4; exit }')"
if [[ -n "${FIRST_CONNECTED_UDID:-}" ]]; then
  BUILD_DEST="id=$FIRST_CONNECTED_UDID"
fi

APP_SCHEME="$(basename "$WORKSPACE" .xcworkspace)"
echo "[AIPA Deploy] Compilando $APP_SCHEME ($CONFIGURATION, embed AipaWatch, dest=$BUILD_DEST)..."
xcodebuild \
  -workspace "$WORKSPACE" \
  -scheme "$APP_SCHEME" \
  -configuration "$CONFIGURATION" \
  -destination "$BUILD_DEST" \
  -derivedDataPath "$DERIVED_DIR" \
  -allowProvisioningUpdates \
  ${TEAM_ARG[@]+"${TEAM_ARG[@]}"} \
  build

APP_PATH="$DERIVED_DIR/Build/Products/${CONFIGURATION}-iphoneos/${APP_SCHEME}.app"
WATCH_APP_PATH="$DERIVED_DIR/Build/Products/${CONFIGURATION}-watchos/AipaWatch.app"
if [[ ! -d "$APP_PATH" ]]; then
  echo "[AIPA Deploy] Error: no se encontro el bundle compilado en $APP_PATH"
  exit 1
fi

echo "[AIPA Deploy] Binario firmado listo: $APP_PATH"
if [[ "$BUILD_ONLY" = "1" ]]; then
  echo "[AIPA Deploy] Modo --build-only finalizado."
  exit 0
fi

INSTALLED=0
OFFLINE=0
FAILED=0

install_for_platform() {
  local plat="$1"
  local dev_id="$2"
  local dev_name="$3"
  local tunnel_state="$4"
  local dev_mode="$5"
  local target_app="$APP_PATH"
  if [[ "$plat" = "watchOS" ]]; then
    [[ -d "$WATCH_APP_PATH" ]] || return 0
    target_app="$WATCH_APP_PATH"
  fi
  if [[ "${dev_mode:-}" = "disabled" ]]; then
    echo "[AIPA Deploy] OMITIDO $dev_name: activa Ajustes -> Privacidad y seguridad -> Modo de desarrollador."
    OFFLINE=$((OFFLINE + 1))
    return 0
  fi
  echo "[AIPA Deploy] Instalando en $dev_name ($plat, estado: $tunnel_state)..."
  if xcrun devicectl device install app --device "$dev_id" "$target_app"; then
    echo "[AIPA Deploy] OK instalado en $dev_name"
    INSTALLED=$((INSTALLED + 1))
  else
    echo "[AIPA Deploy] No se pudo instalar en $dev_name."
    if [[ "$tunnel_state" = "unavailable" ]]; then
      OFFLINE=$((OFFLINE + 1))
    else
      FAILED=$((FAILED + 1))
    fi
  fi
}

while IFS='|' read -r PLAT DEV_ID DEV_NAME _DEV_UDID TUNNEL_STATE DEV_MODE; do
  [[ -z "${DEV_ID:-}" ]] && continue
  install_for_platform "$PLAT" "$DEV_ID" "$DEV_NAME" "$TUNNEL_STATE" "$DEV_MODE"
done <<< "$TARGETS_SUMMARY"

echo "[AIPA Deploy] Resumen ($PROFILE/$CONFIGURATION): instalados=$INSTALLED, omitidos/offline=$OFFLINE, errores=$FAILED"
if [[ "$INSTALLED" -eq 0 ]] && [[ "$FAILED" -gt 0 ]]; then
  exit 2
fi
