#!/usr/bin/env bash
# Find a team's ESPN ids.  ~/smart-mirror/scripts/find-team.sh   (prints a line to paste into config/config.js)
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$REPO_DIR/scripts/lib/common.sh"
TEAM="${TEAM:-}"
ask TEAM "Team name to search for" "Miami Marlins"
node "$REPO_DIR/scripts/lib/find-team.js" "$TEAM"
echo; echo "Paste the line you want into the 'teams: [ ... ]' list in config/config.js (nano ~/smart-mirror/config/config.js), then: pm2 restart magicmirror"
