#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# safe-pull.sh — make "Update from Remote" reliable on a live cPanel install.
#
# The recurring cPanel error is:
#     error: Your local changes to the following files would be overwritten by
#     merge: views/public/home.ejs … Aborting
# It means a tracked file inside the deployment differs from the commit being
# pulled. cPanel just runs `git pull`, so it refuses to touch the file.
#
# This script fixes that permanently, in four layers:
#
#   1. --configure  sets `merge.autoStash` / `rebase.autoStash` on the repo, so
#                   cPanel's own "Update from Remote" stashes the local edit
#                   instead of aborting.
#   2. --check      read-only preflight: says whether a pull would be blocked.
#   3. (default)    backs up every conflicting file to <file>.server.bak,
#                   restores it from the branch, pulls, then verifies.
#   4. --repair     repairs a tree that a previous aborted/auto-stashed pull
#                   left dirty (unmerged paths or conflict markers in files) by
#                   restoring those files from the remote branch.
#
# After the pull it verifies HEAD == origin/<branch> and that no unmerged path
# or conflict marker remains, re-installs dependencies when package.json changed
# (AUTO_INSTALL=1), and touches tmp/restart.txt so Passenger/LiteSpeed reloads
# the app.
#
# Usage (cPanel → Terminal):
#   bash scripts/safe-pull.sh --configure   # run once, then the button is safe
#   bash scripts/safe-pull.sh               # fix + pull + verify
#   bash scripts/safe-pull.sh --check       # preflight only (exit 1 if blocked)
#
# Unattended (recommended): install the cron job with scripts/install-autopull.sh
#
# Environment:
#   BRANCH=main         branch to deploy
#   HARD=1              discard local edits instead of keeping *.server.bak
#   AUTO_INSTALL=1      run `npm install --omit=dev` when dependencies changed
#   RESTART=0|1         force/skip tmp/restart.txt (default: auto when present)
# ---------------------------------------------------------------------------
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

BRANCH="${BRANCH:-main}"
HARD="${HARD:-0}"
AUTO_INSTALL="${AUTO_INSTALL:-0}"
RESTART="${RESTART:-auto}"
MODE="${1:---pull}"

say()  { printf '[safe-pull] %s\n' "$*"; }
fail() { printf '[safe-pull] ERROR: %s\n' "$*" >&2; exit 1; }

command -v git >/dev/null 2>&1 || fail "git is not on PATH (cron PATH may be minimal; use an absolute path)."
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || fail "$(pwd) is not a git repository — cd to the application root."
say "repository: $(pwd)"

# --- 1/2: repository configuration (idempotent) -----------------------------
configure_repo() {
  git config --local core.autocrlf false
  git config --local merge.autoStash true
  git config --local rebase.autoStash true
  say "git config: merge.autoStash=true, rebase.autoStash=true, core.autocrlf=false"
}
configure_repo
[ "$MODE" = "--configure" ] && { say "configured — cPanel → Manage → Update from Remote now stashes local edits instead of aborting."; exit 0; }

say "fetching origin/$BRANCH"
git fetch --prune origin "$BRANCH" || fail "could not fetch origin/$BRANCH (credentials? network?)"

incoming=$(git rev-list --count "HEAD..origin/$BRANCH" 2>/dev/null || echo 0)
say "commits to pull: $incoming"
[ "$incoming" != "0" ] && git --no-pager log --oneline "HEAD..origin/$BRANCH" | head -25

dirty_tracked() { git diff --name-only HEAD -- 2>/dev/null || true; }
unmerged_files() { git diff --name-only --diff-filter=U 2>/dev/null || true; }
marker_files() {
  git grep -lE '^(<<<<<<< |>>>>>>> )' -- . 2>/dev/null || true
}

# --- 3: read-only preflight -------------------------------------------------
if [ "$MODE" = "--check" ]; then
  problem=0
  for f in $(dirty_tracked) $(unmerged_files) $(marker_files); do
    [ -z "$f" ] && continue
    say "would block the pull: $f"
    problem=1
  done
  if [ "$problem" = "0" ]; then
    say "clean tree — 'Update from Remote' will succeed ($incoming commit(s) pending)."
    exit 0
  fi
  say "run 'bash scripts/safe-pull.sh' to repair and pull."
  exit 1
fi

# --- 4: repair whatever a previous pull left behind -------------------------
repair_tree() {
  local unmerged markers f
  unmerged=$(unmerged_files)
  markers=$(marker_files)

  if [ -n "$unmerged" ]; then
    say "unmerged paths from an interrupted/auto-stashed pull:"
    while IFS= read -r f; do [ -n "$f" ] && printf '  %s\n' "$f"; done <<< "$unmerged"
    while IFS= read -r f; do
      [ -z "$f" ] && continue
      [ -f "$f" ] && cp -f "$f" "$f.server.bak"
      # "ours" is the freshly pulled (upstream) side in an autostash conflict
      git checkout --ours -- "$f" 2>/dev/null || git checkout "origin/$BRANCH" -- "$f" 2>/dev/null || true
      git add -- "$f" 2>/dev/null || true
    done <<< "$unmerged"
  fi

  if [ -n "$markers" ]; then
    say "files containing conflict markers:"
    while IFS= read -r f; do [ -n "$f" ] && printf '  %s\n' "$f"; done <<< "$markers"
    while IFS= read -r f; do
      [ -z "$f" ] && continue
      cp -f "$f" "$f.server.bak" 2>/dev/null || true
      if git cat-file -e "origin/$BRANCH:$f" 2>/dev/null; then
        git checkout "origin/$BRANCH" -- "$f" 2>/dev/null || true
      else
        rm -f "$f"   # file only existed locally
      fi
      git add -- "$f" 2>/dev/null || true
    done <<< "$markers"
  fi

  if [ -n "$(unmerged_files)$(marker_files)" ]; then
    say "repair incomplete — resetting the tree to origin/$BRANCH (backups kept)"
    git reset --hard "origin/$BRANCH" || true
  fi
}
repair_tree
[ "$MODE" = "--repair" ] && { say "repair pass finished (no pull requested)."; exit 0; }

# --- 5: clear anything that could still block the pull ----------------------
# Tracked files are RESET to HEAD (never deleted): with merge.autoStash enabled a
# deleted tracked file would be stashed and re-applied onto the new commit, which
# turns into an unmerged path. Untracked collisions are removed.
backup_tracked() {
  local f="$1"
  [ -z "$f" ] && return 0
  if [ "$HARD" = "1" ]; then
    say "  discarding local version of $f"
  elif [ -f "$f" ]; then
    cp -f "$f" "$f.server.bak" && say "  backed up -> $f.server.bak"
  fi
  git checkout -- "$f" 2>/dev/null || git checkout HEAD -- "$f" 2>/dev/null || true
}
backup_untracked() {
  local f="$1"
  [ -z "$f" ] && return 0
  if [ "$HARD" = "1" ]; then
    say "  discarding untracked $f"
  elif [ -f "$f" ]; then
    cp -f "$f" "$f.server.bak" && say "  backed up -> $f.server.bak"
  fi
  rm -f "$f"
}

modified=$(dirty_tracked)
if [ -n "$modified" ]; then
  say "locally modified tracked files:"
  while IFS= read -r f; do [ -n "$f" ] && printf '  %s\n' "$f"; done <<< "$modified"
  while IFS= read -r f; do
    [ -z "$f" ] && continue
    if [ ! -e "$f" ]; then
      git checkout -- "$f" 2>/dev/null && say "  restored deleted file: $f"
      continue
    fi
    if [ -z "$(git diff --ignore-all-space --numstat -- "$f" 2>/dev/null)" ]; then
      # only line endings/whitespace differ (Windows CRLF checkout) — no data loss
      git checkout -- "$f" 2>/dev/null && say "  normalised line endings: $f"
    else
      backup_tracked "$f"
    fi
  done <<< "$modified"
fi

tmpd="$(mktemp -d)"
trap 'rm -rf "$tmpd"' EXIT
git ls-files --others --exclude-standard | sort -u > "$tmpd/local-untracked" || true
git ls-tree -r --name-only "origin/$BRANCH" | sort -u > "$tmpd/remote-tracked" || true
collisions=$(comm -12 "$tmpd/local-untracked" "$tmpd/remote-tracked" || true)
if [ -n "$collisions" ]; then
  say "untracked files that the update would overwrite:"
  while IFS= read -r f; do [ -n "$f" ] && printf '  %s\n' "$f"; done <<< "$collisions"
  while IFS= read -r f; do backup_untracked "$f"; done <<< "$collisions"
fi

if [ -z "$modified" ] && [ -z "$collisions" ]; then
  say "no conflicting local files"
fi

# --- 6: pull ---------------------------------------------------------------
before_sha=$(git rev-parse HEAD)
say "pulling…"
if ! git pull --ff-only origin "$BRANCH"; then
  say "fast-forward not possible — merging instead"
  git pull --no-rebase --no-edit origin "$BRANCH" || fail "the pull did not complete — fix the conflict it printed, then run this script again."
fi

# --- 7: verify (and repair once more if an auto-stash left conflict markers) -
verify_tree() {
  [ "$(git rev-parse HEAD)" = "$(git rev-parse "origin/$BRANCH")" ] || return 1
  [ -z "$(unmerged_files)" ] || return 1
  [ -z "$(marker_files)" ] || return 1
  return 0
}
if ! verify_tree; then
  say "post-pull check failed — repairing the tree and retrying the pull"
  repair_tree
  [ -z "$(unmerged_files)$(marker_files)" ] || git reset --hard "origin/$BRANCH" || true
fi
if ! verify_tree; then
  say "forcing the work tree to origin/$BRANCH (local copies are in *.server.bak)"
  git reset --hard "origin/$BRANCH" || fail "git reset --hard origin/$BRANCH failed"
  git clean -fd >/dev/null 2>&1 || true   # only untracked, non-ignored files
fi
verify_tree || fail "HEAD still differs from origin/$BRANCH after repair — inspect 'git status'."

# --- 8: dependencies + restart --------------------------------------------
pkg_changed=0
if [ -n "$(git diff --name-only "$before_sha" HEAD -- package.json package-lock.json 2>/dev/null)" ]; then
  pkg_changed=1
fi
if [ "$pkg_changed" = "1" ]; then
  if [ "$AUTO_INSTALL" = "1" ] && command -v npm >/dev/null 2>&1; then
    say "package.json changed → npm install --omit=dev"
    npm install --omit=dev --no-audit --no-fund || say "npm install failed — run it manually before restarting."
  else
    say "package.json changed → run: npm install --omit=dev"
  fi
fi

if [ "$RESTART" != "0" ]; then
  if mkdir -p tmp 2>/dev/null && touch tmp/restart.txt 2>/dev/null; then
    say "restart requested (tmp/restart.txt) — Passenger/LiteSpeed reloads the app automatically."
  else
    say "restart the app in cPanel → Setup Node.js App."
  fi
else
  say "RESTART=0 — restart the app in cPanel → Setup Node.js App when convenient."
fi

if [ -n "$modified$collisions" ] && [ "$HARD" != "1" ]; then
  say "server copies kept as *.server.bak — compare with: git diff --no-index <file> <file>.server.bak"
fi

say "HEAD=$(git rev-parse --short HEAD)  origin/$BRANCH=$(git rev-parse --short origin/$BRANCH) — done."
say "verify: curl -s \${APP_URL:-http://localhost:3000}/healthz"

