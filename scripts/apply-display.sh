#!/usr/bin/env bash
# Rotate/configure the mirror's output via wlr-randr. Runs from labwc's autostart; run by hand over SSH after
# editing MIRROR_ROTATION in .env:   ~/smart-mirror/scripts/apply-display.sh
# Settings (all optional, from <repo>/.env):  MIRROR_ROTATION=0|90|180|270   MIRROR_OUTPUT=HDMI-A-1   MIRROR_MODE=1920x1080
set -u
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ -f "$REPO_DIR/.env" ]; then set -a; . "$REPO_DIR/.env"; set +a; fi
ROT="${MIRROR_ROTATION:-90}"; WANT_OUT="${MIRROR_OUTPUT:-}"; MODE="${MIRROR_MODE:-}"

export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
if [ -z "${WAYLAND_DISPLAY:-}" ]; then
	sock="$(find "$XDG_RUNTIME_DIR" -maxdepth 1 -name 'wayland-*' ! -name '*.lock' 2>/dev/null | sort | head -1)"
	[ -n "$sock" ] || { echo "apply-display: no Wayland socket in $XDG_RUNTIME_DIR (is labwc running?)" >&2; exit 1; }
	export WAYLAND_DISPLAY="${sock##*/}"
fi

case "$ROT" in
	0) T=normal ;;
	90|180|270) T="$ROT" ;;
	*) echo "apply-display: MIRROR_ROTATION must be 0, 90, 180 or 270 (got '$ROT')" >&2; exit 2 ;;
esac

outputs=""
for _ in $(seq 1 30); do # outputs can take a few seconds to appear at boot
	outputs="$(wlr-randr 2>/dev/null | grep -E '^[^ ]' | awk '{print $1}')"
	[ -n "$outputs" ] && break
	sleep 1
done
[ -n "$outputs" ] || { echo "apply-display: wlr-randr lists no outputs (no signal? see README troubleshooting)" >&2; exit 1; }

if [ -n "$WANT_OUT" ]; then OUT="$WANT_OUT"
elif grep -qx 'HDMI-A-1' <<< "$outputs"; then OUT="HDMI-A-1"
else OUT="$(head -1 <<< "$outputs")"; fi

args=(--output "$OUT" --transform "$T")
[ -n "$MODE" ] && args+=(--mode "$MODE")
echo "apply-display: wlr-randr ${args[*]}"
exec wlr-randr "${args[@]}"
