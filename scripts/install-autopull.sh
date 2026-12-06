#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# install-autopull.sh — run scripts/safe-pull.sh from cron so the deployment
# repairs and updates itself and the cPanel "Update from Remote" button is
# never needed (and never blocks) again.
#
#   bash scripts/install-autopull.sh              # every 10 minutes
#   INTERVAL=5 bash scripts/install-autopull.sh   # every 5 minutes
#   bash scripts/install-autopull.sh --remove     # remove the job
#   bash scripts/install-autopull.sh --print      # only print the cron line
#
# If the account cannot edit crontab from the shell, the script prints the exact
# line to paste into cPanel → Cron Jobs.
# ---------------------------------------------------------------------------
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

REPO="$(pwd)"
INTERVAL="${INTERVAL:-10}"
MARKER="# yes-father-autopull"
MODE="${1:-install}"
LOG="\$HOME/safe-pull.log"
ENTRY="*/$INTERVAL * * * * cd '$REPO' && AUTO_INSTALL=1 /bin/bash scripts/safe-pull.sh >> $LOG 2>&1 $MARKER"

case "$INTERVAL" in
  ''|*[!0-9]*) echo "[autopull] INTERVAL must be a number of minutes"; exit 1 ;;
esac

if [ "$MODE" = "--print" ]; then
  echo "$ENTRY"
  exit 0
fi

if ! command -v crontab >/dev/null 2>&1; then
  echo "[autopull] The 'crontab' command is not available here."
  echo "[autopull] Paste this line into cPanel → Cron Jobs (Once per minute? use the custom form):"
  echo
  echo "  $ENTRY"
  echo
  exit 0
fi

current="$(crontab -l 2>/dev/null | grep -vF "$MARKER" || true)"

if [ "$MODE" = "--remove" ]; then
  printf '%s\n' "$current" | crontab - && echo "[autopull] removed the auto-pull cron job."
  exit 0
fi

{
  [ -n "$current" ] && printf '%s\n' "$current"
  printf '%s\n' "$ENTRY"
} | crontab - || {
  echo "[autopull] Could not write the crontab. Add this line in cPanel → Cron Jobs instead:"
  echo
  echo "  $ENTRY"
  exit 1
}

echo "[autopull] installed — every $INTERVAL minutes:"
echo "  $ENTRY"
echo "[autopull] log: $HOME/safe-pull.log   (remove with: bash scripts/install-autopull.sh --remove)"
echo "[autopull] The first run repairs any file that is currently blocking a pull."
