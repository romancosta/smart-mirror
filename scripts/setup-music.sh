#!/usr/bin/env bash
# Spotify on the mirror: installs a "Mirror" Spotify speaker (raspotify) and signs the voice assistant in to your Spotify.
# Needs Spotify Premium and the voice assistant already set up (setup-voice.sh). Safe to re-run.
#   ~/smart-mirror/scripts/setup-music.sh            everything (install, sign in)
#   ~/smart-mirror/scripts/setup-music.sh --login    only sign in again
# The sign-in is saved only in ~/smart-mirror/data/spotify.json (readable by you alone, never committed).
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=lib/common.sh
source "$REPO_DIR/scripts/lib/common.sh"
# shellcheck source=lib/audio.sh
source "$REPO_DIR/scripts/lib/audio.sh"
VOICE_DIR="$REPO_DIR/voice"
PY="$VOICE_DIR/.venv/bin/python"
MODE="${1:-all}"
[ "$(id -u)" -ne 0 ] || die "Run as your normal user (admin), not root; the script uses sudo where needed."
[ -x "$PY" ] || die "Set up the voice assistant first: ~/smart-mirror/scripts/setup-voice.sh"

restart_mirror () {
	if command -v pm2 > /dev/null && pm2 describe magicmirror > /dev/null 2>&1; then
		pm2 restart magicmirror --update-env > /dev/null && log "Mirror restarted."
	fi
}

if [ "$MODE" != "--login" ]; then
	sudo true
	# One program at a time uses the jack (sharing it hangs on this Pi): the voice assistant pauses the music while it talks.
	grep -q mirror_dmix /etc/asound.conf 2> /dev/null && SUDO=sudo write_asound_conf /etc/asound.conf

	if ! dpkg -s raspotify > /dev/null 2>&1; then
		log "Installing raspotify (the Spotify speaker program)"
		curl -sL https://dtcooper.github.io/raspotify/install.sh | sh
	fi
	log "Configuring the speaker as \"Mirror\""
	CONF=/etc/raspotify/conf
	[ -f "$CONF.mirror-backup" ] || sudo cp "$CONF" "$CONF.mirror-backup" 2> /dev/null || true
	sudo tee "$CONF" > /dev/null <<CONF
# Written by smart-mirror scripts/setup-music.sh. The original is saved as conf.mirror-backup.
LIBRESPOT_NAME="Mirror"
LIBRESPOT_DEVICE_TYPE="speaker"
LIBRESPOT_DEVICE="default"
LIBRESPOT_BITRATE="160"
LIBRESPOT_INITIAL_VOLUME="60"
LIBRESPOT_ENABLE_VOLUME_NORMALISATION=
LIBRESPOT_DISABLE_AUDIO_CACHE=
LIBRESPOT_SYSTEM_CACHE="/var/cache/raspotify"
LIBRESPOT_QUIET=
CONF
	sudo systemctl enable raspotify > /dev/null 2>&1 || true
	sudo systemctl restart raspotify
	sleep 3
	sudo journalctl -u raspotify -n 40 --no-pager 2> /dev/null | grep -qi "permission denied" && warn "The Spotify speaker can't save its sign-in (permission denied). Tell Claude; the speaker may disappear from Spotify after a reboot."
	systemctl is-active --quiet raspotify || warn "The Spotify speaker didn't start. Look at: sudo journalctl -u raspotify -n 30"
fi

echo
echo "Sign in to Spotify (needs Premium). You need a free Spotify \"app\" ID, made once:"
echo "  1. On a computer or phone go to https://developer.spotify.com/dashboard and log in with your Spotify account."
echo "  2. Create app: any name. Redirect URI: exactly  http://127.0.0.1:8888/callback   Tick \"Web API\". Save."
echo "  3. Open the app's Settings and copy the Client ID (about 32 letters and numbers)."
echo
(cd "$VOICE_DIR" && "$PY" -m mirror_voice.spotify login) || die "Sign-in didn't finish. Run again: $0 --login"
chmod 600 "$REPO_DIR/data/spotify.json" 2> /dev/null || true
restart_mirror
cat <<DONE

Last step, once: on your phone (same Wi-Fi) open Spotify, play any song, tap the speaker icon at the bottom and choose "Mirror".
After that, say: "Hey Mirror, play Radiohead".
DONE
