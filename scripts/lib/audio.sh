#!/usr/bin/env bash
# Mirror speakers: the mirror's original amp board is wired to the Pi 4's 3.5 mm jack (bcm2835 card "Headphones").
# Source this after common.sh; don't execute it. Verified on the Pi 2026-12-08 (left/right correct).
#
# VOLUME GOTCHA: always use amixer's MAPPED scale (-M). bcm2835's raw percentage is linear in dB, so raw 40% is about
# -60 dB (nearly silent). Mapped 55% is about -11.6 dB, which is a comfortable level for this mirror.

AUDIO_CARD="${AUDIO_CARD:-Headphones}"                 # by NAME: card numbers move when HDMI audio comes and goes
AUDIO_DEVICE="plughw:CARD=${AUDIO_CARD},DEV=0"
AUDIO_DEFAULT_VOLUME=55

# volume_valid N: a whole number 0-100.
volume_valid () { [[ "${1:-}" =~ ^[0-9]{1,3}$ ]] && [ "$((10#$1))" -le 100 ]; }

# audio_set_volume N: mapped volume + unmute. Set SUDO=sudo when the user isn't in the audio group yet (install).
audio_set_volume () { run ${SUDO:-} amixer -q -c "$AUDIO_CARD" -M sset PCM "$1%" unmute; }

# audio_store: save the mixer state so it survives a power cut (alsa-restore.service only saves on a clean shutdown).
audio_store () { run sudo alsactl store; }

# audio_level: "[55%] [-11.60dB] [on]" (mapped), or empty if the card isn't there.
audio_level () { amixer -c "$AUDIO_CARD" -M sget PCM 2> /dev/null | grep -o '\[[0-9]*%\].*' | head -1; }

# write_asound_conf FILE: make the jack the ALSA default (MagicMirror/Electron and any player use it). Backs up a
# file that isn't ours once (FILE.mirror-backup). Set SUDO=sudo for /etc.
write_asound_conf () {
	local file="$1"
	if [ -f "$file" ] && ! grep -q "smart-mirror" "$file" && [ ! -f "$file.mirror-backup" ]; then
		${SUDO:-} cp "$file" "$file.mirror-backup"
	fi
	${SUDO:-} tee "$file" > /dev/null <<CONF
# Written by smart-mirror install.sh: the mirror's speakers are on the Pi's 3.5 mm jack.
# The card is chosen by NAME ("$AUDIO_CARD"), not number: numbers change when HDMI audio appears or disappears.
# dmix lets several programs play at once (the voice, game sounds, and Spotify's music) on the one jack.
pcm.!default {
	type plug
	slave.pcm "mirror_dmix"
}
pcm.mirror_dmix {
	type dmix
	ipc_key 5978
	ipc_perm 0666
	slave {
		pcm "hw:CARD=$AUDIO_CARD,DEV=0"
		rate 48000
		period_size 1024
		buffer_size 8192
	}
}
ctl.!default {
	type hw
	card $AUDIO_CARD
}
CONF
}
