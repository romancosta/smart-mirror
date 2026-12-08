#!/usr/bin/env bash
# Sound for the mirror's speakers (its original amp board, wired to the Pi 4's 3.5 mm jack). Called by install.sh;
# safe to run on its own and to re-run:   ~/smart-mirror/scripts/setup-audio.sh
#   - adds you to the "audio" group, makes sure dtparam=audio=on is in config.txt (turns the jack on)
#   - writes /etc/asound.conf so the jack (card "Headphones", by name) is the ALSA default
#   - sets the volume (MIRROR_VOLUME from the environment or .env, default 55, MAPPED scale) and saves it (alsactl store)
# Honors DRY_RUN=1 (prints what it would do).
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$REPO_DIR/scripts/lib/common.sh"
source "$REPO_DIR/scripts/lib/audio.sh"
DRY_RUN="${DRY_RUN:-0}"
USER_NAME="$(id -un)"
if [ "$(id -u)" -eq 0 ] && [ "$DRY_RUN" != "1" ]; then die "Run as your normal user (admin), not root; the script uses sudo where needed."; fi
MIRROR_VOLUME="${MIRROR_VOLUME:-$(env_get "$REPO_DIR/.env" MIRROR_VOLUME)}"; MIRROR_VOLUME="${MIRROR_VOLUME:-$AUDIO_DEFAULT_VOLUME}"
volume_valid "$MIRROR_VOLUME" || die "MIRROR_VOLUME must be a whole number from 0 to 100 (got '$MIRROR_VOLUME')"
MIRROR_VOLUME="$((10#$MIRROR_VOLUME))"

run sudo usermod -aG audio "$USER_NAME"
CONFIG_TXT="$(boot_file config.txt || true)"
AUDIO_REBOOT=0
if [ "$DRY_RUN" = "1" ]; then
	echo "[dry-run] config.txt: ensure dtparam=audio=on (turns on the 3.5 mm jack)"
elif [ -z "$CONFIG_TXT" ]; then
	warn "config.txt not found; can't check dtparam=audio=on"
elif ! grep -qx "dtparam=audio=on" "$CONFIG_TXT" || grep "^dtparam=audio=" "$CONFIG_TXT" | grep -qvx "dtparam=audio=on"; then
	[ -f "$CONFIG_TXT.mirror-backup" ] || sudo cp "$CONFIG_TXT" "$CONFIG_TXT.mirror-backup"
	SUDO=sudo config_txt_set "$CONFIG_TXT" "dtparam=audio=on"
	AUDIO_REBOOT=1
fi
if [ "$DRY_RUN" = "1" ]; then
	echo "[dry-run] write /etc/asound.conf: ALSA default = card $AUDIO_CARD (by name)"
else
	SUDO=sudo write_asound_conf /etc/asound.conf
fi
if [ "$DRY_RUN" != "1" ] && ! sudo amixer -c "$AUDIO_CARD" scontrols > /dev/null 2>&1; then
	warn "The '$AUDIO_CARD' card isn't there yet$([ "$AUDIO_REBOOT" = 1 ] && echo " (the jack was just turned on; it appears after the reboot)"). After rebooting, run: ~/smart-mirror/scripts/set-volume.sh $MIRROR_VOLUME"
else
	SUDO=sudo audio_set_volume "$MIRROR_VOLUME" # sudo: the audio group only applies from the next login
	audio_store
	log "Audio ready: card $AUDIO_CARD is the default, volume ${MIRROR_VOLUME}%. Voice test: ~/smart-mirror/scripts/test-audio.sh"
fi
