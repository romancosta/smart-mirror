#!/usr/bin/env bash
# Change the stock ticker.  ~/smart-mirror/scripts/set-ticker.sh   (or: TICKER=AAPL scripts/set-ticker.sh)
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$REPO_DIR/scripts/lib/common.sh"
source "$REPO_DIR/scripts/lib/edit-config.sh"
TICKER="${TICKER:-}"
ask TICKER "New ticker symbol" "UNH"
cfg_set_ticker "$TICKER"
log "Ticker set to $(printf '%s' "$TICKER" | tr '[:lower:]' '[:upper:]'). Applying…"
command -v pm2 > /dev/null && pm2 restart magicmirror > /dev/null && log "Restarted."
