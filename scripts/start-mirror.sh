#!/usr/bin/env bash
# What pm2 runs. Waits for the labwc Wayland session (pm2 starts at boot, before/while the compositor comes up),
# then runs MagicMirror in Electron. `exec` so pm2 signals reach Electron directly.
# Optional <repo>/.env:  ELECTRON_EXTRA_FLAGS="--disable-gpu"   MM_DIR=/path/to/MagicMirror   WAIT_FOR_WAYLAND=600
set -u
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ -f "$REPO_DIR/.env" ]; then set -a; . "$REPO_DIR/.env"; set +a; fi
MM_DIR="${MM_DIR:-$HOME/MagicMirror}"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"

sock=""
for _ in $(seq 1 "${WAIT_FOR_WAYLAND:-600}"); do
	sock="$(find "$XDG_RUNTIME_DIR" -maxdepth 1 -name 'wayland-*' ! -name '*.lock' 2>/dev/null | sort | head -1)"
	[ -n "$sock" ] && break
	sleep 1
done
[ -n "$sock" ] || { echo "start-mirror: no Wayland session after ${WAIT_FOR_WAYLAND:-600}s (is labwc running on tty1?)" >&2; exit 1; }
export WAYLAND_DISPLAY="${sock##*/}"
[ -S "$XDG_RUNTIME_DIR/bus" ] && export DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"

cd "$MM_DIR" || { echo "start-mirror: $MM_DIR missing (run install.sh)" >&2; exit 1; }
# shellcheck disable=SC2086
exec ./node_modules/.bin/electron js/electron.js --ozone-platform=wayland ${ELECTRON_EXTRA_FLAGS:-}
