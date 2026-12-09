#!/usr/bin/env bash
# Voice assistant setup ("Hey Jarvis" → Claude → a natural ElevenLabs voice). Safe to re-run.
#   ~/smart-mirror/scripts/setup-voice.sh            install everything, test the mic, ask for any missing key
#   ~/smart-mirror/scripts/setup-voice.sh --keys     enter new keys / a new voice (replaces the saved ones)
#   ~/smart-mirror/scripts/setup-voice.sh --refresh  only refresh the Python packages (update.sh runs this)
# Keys are saved ONLY in ~/smart-mirror/data/voice.env (readable by you alone, never committed) and are never printed.
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=lib/common.sh
source "$REPO_DIR/scripts/lib/common.sh"
VOICE_DIR="$REPO_DIR/voice"
VENV="$VOICE_DIR/.venv"
PY="$VENV/bin/python"
KEYS_FILE="${VOICE_KEYS_FILE:-$REPO_DIR/data/voice.env}"
WAKE_WORD="${WAKE_WORD:-hey_jarvis}"
MODE="${1:-all}"

if [ "$(id -u)" -eq 0 ]; then die "Run as your normal user (admin), not root; the script uses sudo where needed."; fi
case "$(uname -m)" in aarch64 | x86_64) ;; *) die "The voice assistant needs a 64-bit system (this one is $(uname -m))." ;; esac

install_python () {
	if [ ! -x "$PY" ]; then
		log "Installing Python tools"
		sudo apt-get install -y -qq python3-venv python3-pip alsa-utils curl > /dev/null
		python3 -m venv "$VENV"
	fi
	log "Installing the voice assistant's Python packages (first time: a few minutes)"
	"$PY" -m pip install -q --upgrade pip
	"$PY" -m pip install -q -r "$VOICE_DIR/requirements.txt"
	"$PY" -m pip install -q --no-deps "openwakeword==0.6.0"
	log "Fetching the wake-word models"
	"$PY" -I -c "from openwakeword.utils import download_models; download_models(['$WAKE_WORD'])" > /dev/null 2>&1 \
		|| die "Couldn't download the wake-word models (is the Pi online?)"
}

if [ "$MODE" = "--refresh" ]; then
	[ -x "$PY" ] || exit 0 # voice was never set up on this mirror: nothing to refresh
	install_python
	exit 0
fi

[ "$MODE" = "--keys" ] || install_python

# ---- microphone -------------------------------------------------------------------------------------------------
MIC="$(cd "$VOICE_DIR" && "$PY" -I -c 'import sys; sys.path.insert(0, "."); from mirror_voice.audio import resolve_mic; print(resolve_mic("auto"))' 2> /dev/null || true)"
if [ -z "$MIC" ]; then
	warn "No USB microphone found. Plug it into one of the Pi's USB ports, then run this script again."
	exit 1
fi
log "Microphone: $MIC"
if [ "$MODE" != "--keys" ] && [ -t 0 ]; then
	read -r -p "Test the microphone now? You'll talk for 4 seconds, then hear it played back. [Y/n]: " reply
	if [[ ! "${reply:-y}" =~ ^[Nn] ]]; then
		echo "  Talk now, from where you'd normally stand..."
		arecord -q -D "$MIC" -f S16_LE -r 16000 -c 1 -d 4 /tmp/mirror-mic-test.wav
		echo "  Playing it back..."
		aplay -q /tmp/mirror-mic-test.wav || warn "Couldn't play the recording"
		rm -f /tmp/mirror-mic-test.wav
		echo "  (Too quiet or muffled? Try another USB port or move the mic so nothing covers it.)"
	fi
fi

# ---- keys -------------------------------------------------------------------------------------------------------
get_key () { [ -f "$KEYS_FILE" ] && sed -n "s/^$1=//p" "$KEYS_FILE" | tail -n1 || true; }
ANTHROPIC_API_KEY_NEW=""; ELEVENLABS_API_KEY_NEW=""; VOICE_ID_NEW=""
OLD_ANTHROPIC="$(get_key ANTHROPIC_API_KEY)"; OLD_ELEVEN="$(get_key ELEVENLABS_API_KEY)"; OLD_VOICE="$(get_key ELEVENLABS_VOICE_ID)"
if [ "$MODE" = "--keys" ] || [ -z "$OLD_ANTHROPIC" ]; then
	ask_secret ANTHROPIC_API_KEY_NEW "Paste your Anthropic API key (typing is hidden; Enter to keep the saved one)"
fi
if [ "$MODE" = "--keys" ] || [ -z "$OLD_ELEVEN" ]; then
	ask_secret ELEVENLABS_API_KEY_NEW "Paste your ElevenLabs API key (typing is hidden; Enter to keep the saved one)"
fi
if [ "$MODE" = "--keys" ] || [ -z "$OLD_VOICE" ]; then
	ask VOICE_ID_NEW "ElevenLabs Voice ID (Enter for the default voice)" "${OLD_VOICE:-}"
fi
A_KEY="${ANTHROPIC_API_KEY_NEW:-$OLD_ANTHROPIC}"; E_KEY="${ELEVENLABS_API_KEY_NEW:-$OLD_ELEVEN}"; V_ID="${VOICE_ID_NEW:-$OLD_VOICE}"
[ -n "$A_KEY" ] && [ -n "$E_KEY" ] || die "Both keys are needed. Run this script again when you have them."
[[ "$A_KEY$E_KEY" =~ ^[A-Za-z0-9_-]+$ ]] || die "A key has unexpected characters (paste it again, without spaces)."
[[ -z "$V_ID" || "$V_ID" =~ ^[A-Za-z0-9]{10,40}$ ]] || die "That Voice ID doesn't look right (it's about 20 letters and numbers)."

# Check each key (headers go through a private temp file, so keys never show up in the process list).
HDR="$(mktemp)"; chmod 600 "$HDR"; trap 'rm -f "$HDR" /tmp/mirror-voice-test.pcm' EXIT
printf 'x-api-key: %s\nanthropic-version: 2023-06-01\n' "$A_KEY" > "$HDR"
code="$(curl -s -o /dev/null -w '%{http_code}' -H @"$HDR" https://api.anthropic.com/v1/models || echo 000)"
case "$code" in
	200) log "Anthropic key works" ;;
	401 | 403) die "The Anthropic key was rejected. Check it at console.anthropic.com → API Keys, then run: $0 --keys" ;;
	*) warn "Couldn't check the Anthropic key (answer $code); saving it anyway" ;;
esac
printf 'xi-api-key: %s\nContent-Type: application/json\n' "$E_KEY" > "$HDR"
TEST_VOICE="${V_ID:-$(cd "$VOICE_DIR" && "$PY" -I -c 'import sys; sys.path.insert(0, "."); from mirror_voice.assistant import DEFAULT_VOICE; print(DEFAULT_VOICE)')}"
code="$(curl -s -o /tmp/mirror-voice-test.pcm -w '%{http_code}' -H @"$HDR" \
	-d '{"text":"Hi! This is your mirror. My voice is all set.","model_id":"eleven_flash_v2_5"}' \
	"https://api.elevenlabs.io/v1/text-to-speech/$TEST_VOICE/stream?output_format=pcm_24000" || echo 000)"
case "$code" in
	200) log "ElevenLabs key works; playing a test line"; aplay -q -t raw -f S16_LE -r 24000 -c 1 /tmp/mirror-voice-test.pcm || true ;;
	401) die "The ElevenLabs key was rejected (does it have Text to Speech access?). Fix it, then run: $0 --keys" ;;
	402 | 403) die "ElevenLabs refused that voice ($code). Library voices may need a paid plan; try a default voice: $0 --keys" ;;
	404 | 400 | 422) die "ElevenLabs doesn't know that Voice ID. Copy it again from the voice's page: $0 --keys" ;;
	*) warn "Couldn't check the ElevenLabs key (answer $code); saving it anyway" ;;
esac

mkdir -p "$(dirname "$KEYS_FILE")"
( umask 077; {
	echo "# Voice assistant keys: written by scripts/setup-voice.sh. Never share or commit this file."
	echo "ANTHROPIC_API_KEY=$A_KEY"
	echo "ELEVENLABS_API_KEY=$E_KEY"
	if [ -n "$V_ID" ]; then echo "ELEVENLABS_VOICE_ID=$V_ID"; fi
} > "$KEYS_FILE.tmp" && mv "$KEYS_FILE.tmp" "$KEYS_FILE" )
log "Keys saved to $KEYS_FILE (only you can read it)"

if command -v pm2 > /dev/null && pm2 describe magicmirror > /dev/null 2>&1; then
	pm2 restart magicmirror --update-env > /dev/null && log "Mirror restarted. Say \"Hey Jarvis\" and ask something."
fi
