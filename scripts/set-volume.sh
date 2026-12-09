#!/usr/bin/env bash
# Set the mirror speakers' volume (0-100 on the MAPPED scale, i.e. what you hear) and keep it across power cuts.
#   ~/smart-mirror/scripts/set-volume.sh 55      (or: VOLUME=55 scripts/set-volume.sh; no number = it asks)
# 55 is the level tested on this mirror. Don't use raw amixer percentages: raw 40% is about -60 dB (near silent).
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$REPO_DIR/scripts/lib/common.sh"
source "$REPO_DIR/scripts/lib/audio.sh"
ENV_FILE="$REPO_DIR/.env"
VOLUME="${1:-${VOLUME:-}}"
CUR="$(env_get "$ENV_FILE" MIRROR_VOLUME)"
ask VOLUME "Speaker volume, 0-100" "${CUR:-$AUDIO_DEFAULT_VOLUME}"
volume_valid "$VOLUME" || die "Volume must be a whole number from 0 to 100 (got '$VOLUME')."
VOLUME="$((10#$VOLUME))"
command -v amixer > /dev/null || die "amixer not found. Install it with: sudo apt-get install -y alsa-utils"
audio_set_volume "$VOLUME" || die "Couldn't set the volume on the '$AUDIO_CARD' card. See the audio section of ~/smart-mirror/scripts/diagnose.sh"
audio_store || warn "Volume set, but 'sudo alsactl store' failed, so it may go back to the old level after a power cut."
env_set "$ENV_FILE" MIRROR_VOLUME "$VOLUME" # a reinstall keeps it
# Forget the phone page's level, which MagicMirror re-applies at start, so this one sticks.
node -e 'const s=require(process.argv[1]); const v=s.load(); if (v.sounds.volume !== null) { v.sounds.volume=null; s.save(v); }' "$REPO_DIR/modules/MMM-Control/lib/settings.js" 2> /dev/null || true
log "Speaker volume ${VOLUME}% $(audio_level) (saved)."
