#!/usr/bin/env bash
# Set (or remove) the PIN for the phone page at http://mirror.local:8080/control.
#   ~/smart-mirror/scripts/set-control-pin.sh        (asks; empty = no PIN)
# Changing the PIN logs out every phone. Stored in the gitignored ~/smart-mirror/.env (mode 600).
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$REPO_DIR/scripts/lib/common.sh"
PIN="${CONTROL_PIN-}"
if [ -z "${CONTROL_PIN+x}" ]; then read -r -s -p "New phone-page PIN, 4 to 8 digits (just Enter = no PIN): " PIN; echo; fi
[[ -z "$PIN" || "$PIN" =~ ^[0-9]{4,8}$ ]] || die "The PIN must be 4 to 8 digits."
env_set "$REPO_DIR/.env" CONTROL_PIN "$PIN"
if [ -n "$PIN" ]; then log "PIN set."; else log "PIN removed: anyone on your Wi-Fi can use the phone page."; fi
command -v pm2 > /dev/null && pm2 restart magicmirror > /dev/null && log "Restarted."
