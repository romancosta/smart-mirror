#!/usr/bin/env bash
# Install or refresh the overheat guard (scripts/heat-guard.sh + systemd timer, every 5 minutes). Safe to re-run:
# does nothing (and asks for no password) when the installed copy already matches the repo.
#   ~/smart-mirror/scripts/install-heat-guard.sh            (install.sh and update.sh run this for you)
# Honors DRY_RUN=1. Turn it off with:  sudo systemctl disable --now mirror-heat-guard.timer
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=lib/common.sh
source "$REPO_DIR/scripts/lib/common.sh"
DEST="${HEAT_GUARD_ROOT:-}" # test hook: install under a fake root instead of /
SUDO="${SUDO-sudo}"

pairs=(
	"scripts/heat-guard.sh:/usr/local/sbin/mirror-heat-guard:755"
	"scripts/mirror-heat-guard.service:/etc/systemd/system/mirror-heat-guard.service:644"
	"scripts/mirror-heat-guard.timer:/etc/systemd/system/mirror-heat-guard.timer:644"
)
changed=0
for p in "${pairs[@]}"; do
	IFS=: read -r src dst mode <<< "$p"
	cmp -s "$REPO_DIR/$src" "$DEST$dst" 2> /dev/null && continue
	changed=1
	run $SUDO install -D -m "$mode" "$REPO_DIR/$src" "$DEST$dst"
done

if [ "$changed" = 1 ]; then
	log "Overheat guard installed/updated (checks every 5 min, powers off at ${HEAT_LIMIT_C:-85}°C)"
	if [ -z "$DEST" ]; then
		run $SUDO systemctl daemon-reload
		run $SUDO systemctl enable --now mirror-heat-guard.timer
	fi
elif [ -z "$DEST" ] && [ "${DRY_RUN:-0}" != "1" ] && ! systemctl is-enabled --quiet mirror-heat-guard.timer 2> /dev/null; then
	warn "Overheat guard is installed but turned off (sudo systemctl enable --now mirror-heat-guard.timer to turn it back on)"
fi
