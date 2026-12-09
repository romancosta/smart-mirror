#!/usr/bin/env bash
# Set the stocks on the mirror (up to 5, top to bottom).
#   ~/smart-mirror/scripts/set-ticker.sh MOD AAPL SPY      (no arguments: prompts; or TICKER="MOD AAPL" scripts/set-ticker.sh)
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$REPO_DIR/scripts/lib/common.sh"
source "$REPO_DIR/scripts/lib/edit-config.sh"
if [ "$#" -gt 0 ]; then TICKER="$*"; else TICKER="${TICKER:-}"; ask TICKER "Ticker symbols, up to 5, separated by spaces" "UNH"; fi
read -ra TICKERS <<< "$TICKER" # split on spaces, no wildcard expansion
cfg_set_ticker "${TICKERS[@]}"
# Stocks picked on the phone page override config.js; clear them so these show.
node -e 'const s=require(process.argv[1]); const v=s.load(); v.stock.list=null; s.save(v);' "$REPO_DIR/modules/MMM-Control/lib/settings.js" 2> /dev/null || true
log "Stocks set to $(printf '%s' "$TICKER" | tr '[:lower:]' '[:upper:]'). Applying…"
command -v pm2 > /dev/null && pm2 restart magicmirror > /dev/null && log "Restarted."
