#!/usr/bin/env bash
# Optional: make SSH key-only (no password logins, no root login). Refuses unless an authorized key is already
# installed, so you can't lock yourself out. Test that key login works FIRST (README: "Security").
#   ~/smart-mirror/scripts/harden-ssh.sh [--yes]
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$REPO_DIR/scripts/lib/common.sh"
ROOT="${MIRROR_ROOT:-}"; KEYS="${AUTH_KEYS:-$HOME/.ssh/authorized_keys}"
SUDO=""; if [ -z "$ROOT" ] && [ "$(id -u)" -ne 0 ]; then SUDO=sudo; fi
grep -qE '^(ssh-(ed25519|rsa)|ecdsa-sha2-[a-z0-9]+|sk-[a-z0-9@.-]+) ' "$KEYS" 2> /dev/null \
	|| die "No SSH public key in $KEYS. Add yours first (README: Security), confirm 'ssh admin@mirror.local' works WITHOUT a password, then re-run."
if [ "${1:-}" != "--yes" ] && [ -t 0 ]; then
	read -r -p "Have you confirmed that key login works from your PC? Password logins will be turned off. (yes/no) " a
	[ "$a" = "yes" ] || die "Aborted: test key login first."
fi
CONF="$ROOT/etc/ssh/sshd_config.d/99-mirror-hardening.conf"
$SUDO mkdir -p "$(dirname "$CONF")"
printf '# Managed by smart-mirror (scripts/harden-ssh.sh)\nPasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin no\n' | $SUDO tee "$CONF" > /dev/null
if [ -z "$ROOT" ]; then
	$SUDO sshd -t || { $SUDO rm -f "$CONF"; die "sshd rejected the config; reverted."; }
	$SUDO systemctl reload ssh
fi
log "SSH is now key-only. Existing sessions stay open; keep this one open until you've tested a new login."
