#!/usr/bin/env bash
# Pull the latest repo, refresh MagicMirror/modules, validate the config, restart. Safe to re-run.
#   ~/smart-mirror/update.sh
# Your local edits (config.js changes, helper-script changes) are kept: stashed, then re-applied after the pull.
# If the result fails validation, the repo is rolled back and the running mirror is left alone.
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib/common.sh
source "$REPO_DIR/scripts/lib/common.sh"
cd "$REPO_DIR"

STASHED=0
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
	log "Keeping your local edits (stashing, will re-apply)"
	git stash push -q -m "update.sh auto-stash"
	STASHED=1
fi
restore_stash () { # re-apply local edits; on conflict keep the stash and continue with the clean upstream version
	[ "$STASHED" = "1" ] || return 0
	if git stash pop -q 2> /dev/null; then STASHED=0; return 0; fi
	git reset -q --hard HEAD
	warn "Your local edits conflict with the update. The update was applied WITHOUT them; they're saved in 'git stash list' (inspect: git stash show -p)."
	STASHED=0
}

PREV="$(git rev-parse HEAD)"
log "Pulling latest"
if ! git pull --ff-only; then
	restore_stash
	die "git pull failed (network, or the branch can't fast-forward). Nothing was changed."
fi
NEW="$(git rev-parse HEAD)"
[ "$PREV" = "$NEW" ] && log "Already up to date (re-checking install anyway)"
restore_stash

log "Refreshing MagicMirror + modules"
"$REPO_DIR/scripts/setup-magicmirror.sh"

# Keep the root-owned Wi-Fi guard in step with the repo (only if it was installed by setup-wifi.sh).
if [ -f /usr/local/sbin/mirror-wifi-guard ] && ! cmp -s "$REPO_DIR/scripts/wifi-guard.sh" /usr/local/sbin/mirror-wifi-guard; then
	log "Updating the Wi-Fi guard"
	sudo install -m 755 "$REPO_DIR/scripts/wifi-guard.sh" /usr/local/sbin/mirror-wifi-guard
	sudo install -m 755 "$REPO_DIR/scripts/comitup-callback" /usr/local/bin/comitup-callback 2> /dev/null || true
	sudo systemctl restart mirror-wifi-guard.service || true
fi

# Overheat guard: checks the CPU temperature every 5 minutes and powers off at 85°C. Installs itself on the first update.
"$REPO_DIR/scripts/install-heat-guard.sh" || warn "Couldn't install/refresh the overheat guard (re-run: ~/smart-mirror/scripts/install-heat-guard.sh)"

# Voice assistant: refresh its Python packages if it was set up (setup-voice.sh); does nothing otherwise.
"$REPO_DIR/scripts/setup-voice.sh" --refresh || warn "Couldn't refresh the voice assistant (re-run: ~/smart-mirror/scripts/setup-voice.sh)"

# Existing installs don't get the Wi-Fi extras from an update: say so loudly (the hotspot is the recovery path if Wi-Fi is lost).
if [ ! -f /etc/NetworkManager/conf.d/99-mirror-wifi.conf ]; then
	warn "Wi-Fi setup (country, power-save off, setup hotspot, automatic security updates) has NOT been applied on this Pi. Run it while the Pi has internet:  ~/smart-mirror/scripts/setup-wifi.sh --yes"
fi

log "Validating config"
if ! (cd "${MM_DIR:-$HOME/MagicMirror}" && node js/check_config.js); then
	warn "Config check failed — rolling back to ${PREV:0:7}; the running mirror was not touched."
	git stash push -q -m "update.sh: edits at failed update" 2> /dev/null || true
	git reset -q --hard "$PREV"
	git stash list | grep -q "update.sh: edits at failed update" && git stash pop -q 2> /dev/null || true
	"$REPO_DIR/scripts/setup-magicmirror.sh" > /dev/null 2>&1 || true
	exit 1
fi

log "Restarting"
pm2 startOrRestart ecosystem.config.js --update-env
pm2 save > /dev/null
log "Updated ${PREV:0:7} -> ${NEW:0:7}. Watch it start:  pm2 logs magicmirror --lines 30"
