#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# safe-pull.sh — recover from Git refusing to update a live deployment.
#
# Fixes both cPanel errors:
#   "error: Your local changes to the following files would be overwritten by
#    merge: app.js … Aborting"
#   "error: The following untracked working tree files would be overwritten…"
#
# Both mean: the server's working tree has a file that the incoming commits
# also contain. `git pull` refuses to destroy it, so the deployment stalls.
#
# What this script does, in order:
#   1. cd to the repository root and fetch the branch
#   2. list the incoming commits (so you can see what is about to change)
#   3. copy every conflicting local file to <file>.server.bak and remove it
#      (tracked modifications, local deletions and untracked collisions)
#   4. pull fast-forward only, merging only if the branch has diverged
#   5. verify HEAD == origin/<branch> and tell you what to do next
#
# Nothing is ever thrown away silently: every removed file keeps a .bak copy
# next to it. Use HARD=1 to discard local edits instead of keeping backups.
#
# Usage (cPanel → Terminal):
#   cd ~/yes-father            # the application root from Git Version Control
#   bash scripts/safe-pull.sh
#
#   BRANCH=main bash scripts/safe-pull.sh     # explicit branch
#   HARD=1 bash scripts/safe-pull.sh          # discard local edits (no .bak)
# ---------------------------------------------------------------------------
set -euo pipefail
cd "$(dirname "$0")/.."

BRANCH="${BRANCH:-main}"
HARD="${HARD:-0}"
say() { printf '[safe-pull] %s\n' "$*"; }

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  say "ERROR: $(pwd) is not a git repository — cd to the application root first."
  exit 1
fi
say "repository: $(pwd)"

say "fetching origin/$BRANCH"
git fetch --prune origin "$BRANCH"

incoming=$(git rev-list --count "HEAD..origin/$BRANCH" || echo 0)
say "commits to pull: $incoming"
if [ "$incoming" != "0" ]; then
  git --no-pager log --oneline "HEAD..origin/$BRANCH" | head -25
fi

# --- collect everything that would block the merge -------------------------
modified=$(git diff --name-only HEAD -- 2>/dev/null || true)

tmpd="$(mktemp -d)"
trap 'rm -rf "$tmpd"' EXIT
git ls-files --others --exclude-standard | sort -u > "$tmpd/local-untracked" || true
git ls-tree -r --name-only "origin/$BRANCH" | sort -u > "$tmpd/remote-tracked" || true
collisions=$(comm -12 "$tmpd/local-untracked" "$tmpd/remote-tracked" || true)

backup_and_remove() {
  f="$1"
  [ -z "$f" ] && return 0
  if [ "$HARD" = "1" ]; then
    say "  discarding local version of $f"
  elif [ -f "$f" ]; then
    cp -f "$f" "$f.server.bak"
    say "  backed up -> $f.server.bak"
  fi
  rm -f "$f"
}

if [ -n "$modified" ]; then
  say "locally modified tracked files:"
  while IFS= read -r f; do [ -n "$f" ] && printf '  %s\n' "$f"; done <<< "$modified"
  while IFS= read -r f; do backup_and_remove "$f"; done <<< "$modified"
fi
if [ -n "$collisions" ]; then
  say "untracked files that the update would overwrite:"
  while IFS= read -r f; do [ -n "$f" ] && printf '  %s\n' "$f"; done <<< "$collisions"
  while IFS= read -r f; do backup_and_remove "$f"; done <<< "$collisions"
fi
if [ -z "$modified" ] && [ -z "$collisions" ]; then
  say "no conflicting local files"
fi

# --- does the update need a dependency refresh? ----------------------------
pkg_changed=0
if git diff --name-only "HEAD" "origin/$BRANCH" -- package.json package-lock.json 2>/dev/null | grep -q .; then
  pkg_changed=1
fi

say "pulling…"
if ! git pull --ff-only origin "$BRANCH"; then
  say "fast-forward not possible — merging instead"
  git pull --no-rebase --no-edit origin "$BRANCH"
fi

head_sha=$(git rev-parse --short HEAD)
remote_sha=$(git rev-parse --short "origin/$BRANCH")
say "HEAD=$head_sha  origin/$BRANCH=$remote_sha"
if [ "$head_sha" != "$remote_sha" ]; then
  say "WARNING: HEAD does not match origin/$BRANCH — check 'git status' before restarting."
fi
if [ "$pkg_changed" = "1" ]; then
  say "package.json/package-lock.json changed → run: npm install --omit=dev"
fi

if [ -n "$modified$collisions" ] && [ "$HARD" != "1" ]; then
  say "server copies were kept as *.server.bak — compare with: git diff --no-index <file> <file>.server.bak"
fi
say "next: cPanel → Setup Node.js App → Restart, then open /healthz to confirm the revision."

