#!/usr/bin/env bash
set -euo pipefail

# Helper to either:
#   1) fork-branch: keep upstream link to ai-portable-assistant while developing on your own fork + feature branch
#   2) detach: point origin to your own private repository and optionally reset commit history

MODE=""
ORIGIN_URL=""
BRANCH_NAME="feat/my-assistant"
FRESH_HISTORY="false"

usage() {
  cat <<'EOF'
Usage:
  scripts/aipa-detach-repo.sh --mode fork-branch [--origin <your-fork-url>] [--branch <branch-name>]
  scripts/aipa-detach-repo.sh --mode detach --origin <your-private-repo-url> [--fresh-history]

Options:
  --mode            fork-branch | detach
  --origin          Target remote URL (required for detach; optional for fork-branch)
  --branch          Branch name to create in fork-branch mode (default: feat/my-assistant)
  --fresh-history   Create a clean orphan initial commit in detach mode
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --mode)
      MODE="${2:-}"
      shift 2
      ;;
    --origin)
      ORIGIN_URL="${2:-}"
      shift 2
      ;;
    --branch)
      BRANCH_NAME="${2:-}"
      shift 2
      ;;
    --fresh-history)
      FRESH_HISTORY="true"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage
      exit 1
      ;;
  esac
done

if [[ "$MODE" != "fork-branch" && "$MODE" != "detach" ]]; then
  echo "Error: --mode must be 'fork-branch' or 'detach'." >&2
  usage
  exit 1
fi

if [[ -n "$(git status --porcelain)" ]]; then
  echo "Error: working tree has uncommitted changes. Commit or stash them first." >&2
  exit 1
fi

if [[ "$MODE" == "fork-branch" ]]; then
  if git remote get-url origin >/dev/null 2>&1 && [[ -n "$ORIGIN_URL" ]]; then
    CURRENT_ORIGIN="$(git remote get-url origin)"
    if [[ "$CURRENT_ORIGIN" != "$ORIGIN_URL" ]]; then
      if ! git remote get-url upstream >/dev/null 2>&1; then
        git remote rename origin upstream
        echo "Renamed template remote to 'upstream' ($CURRENT_ORIGIN)."
      fi
      git remote add origin "$ORIGIN_URL" 2>/dev/null || git remote set-url origin "$ORIGIN_URL"
      echo "Set 'origin' to your fork ($ORIGIN_URL)."
    fi
  fi

  if git show-ref --verify --quiet "refs/heads/$BRANCH_NAME"; then
    git checkout "$BRANCH_NAME"
  else
    git checkout -b "$BRANCH_NAME"
  fi

  echo "Ready in fork-branch mode on branch '$BRANCH_NAME'."
  echo "Next: push your branch with: git push -u origin $BRANCH_NAME"
  exit 0
fi

# detach mode
if [[ -z "$ORIGIN_URL" ]]; then
  echo "Error: --origin <your-private-repo-url> is required in detach mode." >&2
  exit 1
fi

if git remote get-url upstream >/dev/null 2>&1; then
  git remote remove upstream
fi

if git remote get-url origin >/dev/null 2>&1; then
  git remote set-url origin "$ORIGIN_URL"
else
  git remote add origin "$ORIGIN_URL"
fi

if [[ "$FRESH_HISTORY" == "true" ]]; then
  git checkout --orphan _aipa_detached_tmp
  git add -A
  git commit -m "chore: initialize personal assistant from ai-portable-assistant"
  git branch -M main
  echo "Created clean orphan 'main' history."
fi

echo "Detached successfully. Remote 'origin' points to: $ORIGIN_URL"
echo "Next: verify git remote -v and push when ready with: git push -u origin main"
