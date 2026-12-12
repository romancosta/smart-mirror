#!/usr/bin/env bash
# Voice assistant setup ("Hey Jarvis" → Claude → a natural ElevenLabs voice). Safe to re-run.
#   ~/smart-mirror/scripts/setup-voice.sh            install everything, test the mic, ask for any missing key
#   ~/smart-mirror/scripts/setup-voice.sh --keys     enter new keys / a new voice (replaces the saved ones)
#   ~/smart-mirror/scripts/setup-voice.sh --wake-word  use your own wake phrase ("Hey Mirror"): a Picovoice keyword file
#                                                      copied to ~/smart-mirror/data/wake-word.ppn + your Picovoice AccessKey
#   ~/smart-mirror/scripts/setup-voice.sh --usage-key  optional: an Anthropic Admin API key, so the usage reading shows
#                                                      your organization's real Claude spend instead of an estimate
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

[ "$MODE" = "--keys" ] || [ "$MODE" = "--usage-key" ] || install_python

get_key () { [ -f "$KEYS_FILE" ] && sed -n "s/^$1=//p" "$KEYS_FILE" | tail -n1 || true; }
# set_key NAME VALUE: add or replace one line of data/voice.env (owner-only), keeping the others
set_key () {
	mkdir -p "$(dirname "$KEYS_FILE")"
	( umask 077
	{ if [ -f "$KEYS_FILE" ]; then grep -v "^$1=" "$KEYS_FILE" || true; else echo "# Voice assistant keys: written by scripts/setup-voice.sh. Never share or commit this file."; fi
	  if [ -n "$2" ]; then printf '%s=%s\n' "$1" "$2"; fi; } > "$KEYS_FILE.tmp" && mv "$KEYS_FILE.tmp" "$KEYS_FILE" )
}
restart_mirror () {
	if command -v pm2 > /dev/null && pm2 describe magicmirror > /dev/null 2>&1; then
		pm2 restart magicmirror --update-env > /dev/null && log "Mirror restarted. $1"
	fi
}

# ---- Anthropic Admin API key (real spend for MMM-Usage) ---------------------------------------------------------
if [ "$MODE" = "--usage-key" ]; then
	ADMIN_KEY=""
	ask_secret ADMIN_KEY "Paste your Anthropic Admin API key, sk-ant-admin... (typing is hidden; Enter alone removes the saved one)"
	if [ -z "$ADMIN_KEY" ]; then set_key ANTHROPIC_ADMIN_KEY ""; log "Admin key removed: the usage reading estimates Claude spend."; restart_mirror ""; exit 0; fi
	[[ "$ADMIN_KEY" =~ ^sk-ant-admin[A-Za-z0-9_-]+$ ]] || die "That isn't an Admin API key (it starts with sk-ant-admin). Only organization accounts can create one (Console → Settings → Admin keys); an individual account can't, and the reading keeps estimating."
	HDR="$(mktemp)"; chmod 600 "$HDR"; trap 'rm -f "$HDR"' EXIT
	printf 'x-api-key: %s\nanthropic-version: 2026-10-21\nanthropic-beta: analytics-usage-cost-2026-08-24\n' "$ADMIN_KEY" > "$HDR"
	code="$(curl -s -o /dev/null -w '%{http_code}' -H @"$HDR" "https://api.anthropic.com/v1/organizations/analytics/cost?starting_at=$(date -u +%Y-%m-01)T00:00:00Z" || echo 000)"
	case "$code" in
		200) log "Admin key works" ;;
		401 | 403) die "Anthropic refused that key ($code). It must be an Admin key of your organization." ;;
		*) warn "Couldn't check the key (answer $code); saving it anyway" ;;
	esac
	set_key ANTHROPIC_ADMIN_KEY "$ADMIN_KEY"
	log "Saved to $KEYS_FILE (only you can read it)"
	restart_mirror "The usage reading now shows your real Claude spend."
	exit 0
fi

# ---- custom wake word -------------------------------------------------------------------------------------------
if [ "$MODE" = "--wake-word" ]; then
	PPN="$REPO_DIR/data/wake-word.ppn"
	if [ ! -f "$PPN" ]; then
		found="$(ls -t "$HOME"/*.ppn "$HOME"/Downloads/*.ppn 2> /dev/null | head -n1 || true)"
		[ -n "$found" ] || die "No keyword file. Copy the .ppn file you downloaded from Picovoice (Raspberry Pi version) to the Pi first, e.g. from your PC:  scp <file>.ppn admin@<pi-address>:~/"
		mkdir -p "$(dirname "$PPN")"; cp "$found" "$PPN"; chmod 600 "$PPN"
		log "Using keyword file $(basename "$found")"
	fi
	PV_KEY=""
	ask_secret PV_KEY "Paste your Picovoice AccessKey (typing is hidden; Enter to keep the saved one)"
	PV_KEY="${PV_KEY:-$(get_key PICOVOICE_ACCESS_KEY)}"
	[ -n "$PV_KEY" ] || die "The AccessKey is needed (Picovoice Console → AccessKey)."
	[[ "$PV_KEY" =~ ^[A-Za-z0-9+/=_-]+$ ]] || die "That AccessKey has unexpected characters (paste it again, without spaces)."
	if ! out="$(cd "$VOICE_DIR" && PV_KEY="$PV_KEY" PPN="$PPN" "$PY" -I -c '
import os, pvporcupine
try:
    pvporcupine.create(access_key=os.environ["PV_KEY"], keyword_paths=[os.environ["PPN"]]).delete()
except Exception as e:
    raise SystemExit(type(e).__name__)
' 2>&1)"; then
		case "$out" in
			*Activation* | *Key*) die "Picovoice didn't accept the AccessKey ($out). Copy it again from the Picovoice Console, then re-run with --wake-word." ;;
			*) die "Picovoice couldn't start ($out). Check both: the AccessKey is copied in full, and the keyword file is the Raspberry Pi version (copy it again; it replaces data/wake-word.ppn)." ;;
		esac
	fi
	set_key PICOVOICE_ACCESS_KEY "$PV_KEY"
	log "Custom wake word ready"
	restart_mirror "Try your wake phrase now."
	exit 0
fi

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
ANTHROPIC_API_KEY_NEW=""; ELEVENLABS_API_KEY_NEW=""; VOICE_ID_NEW=""
OLD_ANTHROPIC="$(get_key ANTHROPIC_API_KEY)"; OLD_ELEVEN="$(get_key ELEVENLABS_API_KEY)"; OLD_VOICE="$(get_key ELEVENLABS_VOICE_ID)"
if [ "$MODE" = "--keys" ] || [ -z "$OLD_ANTHROPIC" ]; then
	ask_secret ANTHROPIC_API_KEY_NEW "Paste your Anthropic API key (typing is hidden; Enter to keep the saved one)"
fi
if [ "$MODE" = "--keys" ] || [ -z "$OLD_ELEVEN" ]; then
	ask_secret ELEVENLABS_API_KEY_NEW "Paste your ElevenLabs API key (typing is hidden; Enter to keep the saved one)"
fi
if [ "$MODE" = "--keys" ] || [ -z "$OLD_VOICE" ]; then
	CONFIG_VOICE="$(sed -n 's/^[[:space:]]*voiceId: "\([A-Za-z0-9]*\)".*/\1/p' "$REPO_DIR/config/config.js" | head -n1)"
	ask VOICE_ID_NEW "ElevenLabs Voice ID (Enter to keep this one)" "${OLD_VOICE:-${CONFIG_VOICE:-onwK4e9ZLuTAKqWW03F9}}"
fi
A_KEY="${ANTHROPIC_API_KEY_NEW:-$OLD_ANTHROPIC}"; E_KEY="${ELEVENLABS_API_KEY_NEW:-$OLD_ELEVEN}"; V_ID="${VOICE_ID_NEW:-$OLD_VOICE}"
[ -n "$A_KEY" ] && [ -n "$E_KEY" ] || die "Both keys are needed. Run this script again when you have them."
for _k in A_KEY E_KEY; do
	[[ "${!_k}" =~ ^[A-Za-z0-9_-]+$ ]] || die "The $([ "$_k" = A_KEY ] && echo Anthropic || echo ElevenLabs) key has unexpected characters (paste it again, or copy only the key itself)."
done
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

set_key ANTHROPIC_API_KEY "$A_KEY"
set_key ELEVENLABS_API_KEY "$E_KEY"
set_key ELEVENLABS_VOICE_ID "$V_ID"
log "Keys saved to $KEYS_FILE (only you can read it)"
if [ -f "$REPO_DIR/data/wake-word.ppn" ] && [ -n "$(get_key PICOVOICE_ACCESS_KEY)" ]; then WAKE="your wake phrase"; else WAKE="\"Hey Mirror\""; fi
restart_mirror "Say $WAKE and ask something."
