#!/usr/bin/env bash
# Play a short voice test through the mirror speakers (3.5 mm jack): "Front Left" from the left speaker, then
# "Front Right" from the right. Stops after 15 seconds at most.   ~/smart-mirror/scripts/test-audio.sh
set -uo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$REPO_DIR/scripts/lib/common.sh"
source "$REPO_DIR/scripts/lib/audio.sh"
command -v speaker-test > /dev/null || die "speaker-test not found. Install it with: sudo apt-get install -y alsa-utils"
log "Device $AUDIO_DEVICE, volume $(audio_level || true)"
log "Listen: \"Front Left\" from the LEFT speaker, then \"Front Right\" from the RIGHT."
timeout 15 speaker-test -D "$AUDIO_DEVICE" -c 2 -t wav -l 1
rc=$?
case "$rc" in
	0) log "Done. Too quiet or loud? ~/smart-mirror/scripts/set-volume.sh <0-100>" ;;
	124) warn "Stopped after 15 seconds."; exit "$rc" ;;
	*) warn "speaker-test failed (exit $rc). See the audio section of ~/smart-mirror/scripts/diagnose.sh"; exit "$rc" ;;
esac
