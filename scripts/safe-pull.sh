#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# safe-pull.sh — optional helper for cPanel → Terminal.
#
# Fixes: "error: Your local changes to the following files would be
# overwritten by merge: … Aborting"  (cPanel "Update from Remote")
#
# What it does:
#   1. fetches the branch
#   2. any tracked file that differs locally is copied to <file>.server.bak
#      and removed from the work tree (so the merge can write it)
#   3. pulls (fast-forward first, merge as a fallback)
#
# Usage:
#   ./scripts/safe-pull.sh              # keep server edits as .bak files
#   BRANCH=main ./scripts/safe-pull.sh  # explicit branch
# ---------------------------------------------------------------------------
set -euo pipefail
cd "$(dirname "$0")/.."
BRANCH="${BRANCH:-main}"

echo "[safe-pull] fetching origin/$BRANCH"
git fetch origin "$BRANCH"

changed=$(git diff --name-only HEAD -- | grep -vE '^\.env$' || true)
if [ -n "${changed}" ]; then
  echo "[safe-pull] locally modified tracked files:"
  echo "$changed"
  while IFS= read -r f; do
    [ -z "$f" ] && continue
    cp -f "$f" "$f.server.bak"
    rm -f "$f"
    echo "[safe-pull]   backed up -> $f.server.bak"
  done <<< "$changed"
else
  echo "[safe-pull] no conflicting local changes"
fi

echo "[safe-pull] pulling…"
if ! git pull --ff-only origin "$BRANCH"; then
  echo "[safe-pull] fast-forward not possible, merging"
  git pull --no-rebase origin "$BRANCH"
fi

echo "[safe-pull] done — restart the app in cPanel → Setup Node.js App"
