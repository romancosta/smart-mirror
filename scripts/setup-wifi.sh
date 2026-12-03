#!/usr/bin/env bash
# Wi-Fi as a first-class connection. Idempotent; install.sh runs it, and you can re-run it any time:
#   ~/smart-mirror/scripts/setup-wifi.sh [--no-hotspot] [--yes] [--dry-run]
# 1. Regulatory domain (default US) so all legal channels/power work and Wi-Fi isn't rfkill-blocked.
# 2. Wi-Fi power saving OFF (a common cause of dropouts), for every connection incl. the hotspot.
# 3. comitup: a password-protected setup hotspot + captive portal so you can join a new network from a phone with
#    no keyboard (the mirror shows the hotspot name/password). A guard service allows it ONLY when there is no
#    Ethernet and no Wi-Fi connection: with Ethernet plugged in, or Wi-Fi connected, nothing is broadcast.
# Env: WIFI_COUNTRY (2 letters, default US)  WIFI_HOTSPOT (yes|no, default yes)
# Test hook: MIRROR_ROOT=<dir> writes config files under <dir> and skips every system command.
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=lib/common.sh
source "$REPO_DIR/scripts/lib/common.sh"

DRY_RUN="${DRY_RUN:-0}"; ASSUME_YES="${ASSUME_YES:-0}"; WIFI_HOTSPOT="${WIFI_HOTSPOT:-}"
for a in "$@"; do
	case "$a" in
		--no-hotspot) WIFI_HOTSPOT=no ;;
		--yes|-y) ASSUME_YES=1 ;;
		--dry-run) DRY_RUN=1 ;;
		-h|--help) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
		*) die "unknown option: $a" ;;
	esac
done
export DRY_RUN ASSUME_YES

ROOT="${MIRROR_ROOT:-}"
SUDO=""; if [ -z "$ROOT" ] && [ "$(id -u)" -ne 0 ]; then SUDO=sudo; fi
export SUDO

WIFI_COUNTRY="${WIFI_COUNTRY:-}"
ask WIFI_COUNTRY "Wi-Fi regulatory country (2 letters)" "US"
WIFI_COUNTRY="$(printf '%s' "$WIFI_COUNTRY" | tr '[:lower:]' '[:upper:]')"
[[ "$WIFI_COUNTRY" =~ ^[A-Z]{2}$ ]] || die "Wi-Fi country must be 2 letters (e.g. US), got '$WIFI_COUNTRY'"
ask WIFI_HOTSPOT "Install the Wi-Fi setup hotspot (comitup) so you can join a new network from your phone? (yes/no)" "yes"

case "$(printf '%s' "$WIFI_HOTSPOT" | tr '[:upper:]' '[:lower:]')" in y|yes|true|1) WIFI_HOTSPOT=yes ;; *) WIFI_HOTSPOT=no ;; esac

# System commands: skipped in dry-run and under MIRROR_ROOT (tests); otherwise run.
sysrun () {
	if [ "$DRY_RUN" = "1" ] || [ -n "$ROOT" ]; then printf '[skip] %s\n' "$*"; else "$@"; fi
}
# writefile PATH MODE  (content on stdin): writes under $ROOT, as root when needed; nothing in dry-run.
writefile () {
	local path="$ROOT$1" mode="$2" tmp
	if [ "$DRY_RUN" = "1" ]; then printf '[dry-run] write %s (mode %s)\n' "$path" "$mode"; cat > /dev/null; return 0; fi
	tmp="$(mktemp)"; cat > "$tmp"
	$SUDO mkdir -p "$(dirname "$path")"
	$SUDO install -m "$mode" "$tmp" "$path"
	rm -f "$tmp"
}

# ---------------------------------------------------------------- 1. regulatory domain
log "Wi-Fi country: $WIFI_COUNTRY"
CMDLINE=""
for c in "$ROOT/boot/firmware/cmdline.txt" "$ROOT/boot/cmdline.txt"; do [ -f "$c" ] && { CMDLINE="$c"; break; }; done
if [ -z "$CMDLINE" ]; then
	warn "cmdline.txt not found; the country will be set for this boot only"
elif [ "$DRY_RUN" = "1" ]; then
	echo "[dry-run] cmdline.txt: cfg80211.ieee80211_regdom=$WIFI_COUNTRY"
else
	[ -f "$CMDLINE.mirror-backup" ] || $SUDO cp "$CMDLINE" "$CMDLINE.mirror-backup"
	cmdline_set "$CMDLINE" "cfg80211.ieee80211_regdom=$WIFI_COUNTRY"
fi
writefile /etc/modprobe.d/mirror-cfg80211.conf 644 <<CONF
# Managed by smart-mirror (scripts/setup-wifi.sh)
options cfg80211 ieee80211_regdom=$WIFI_COUNTRY
CONF
sysrun $SUDO iw reg set "$WIFI_COUNTRY"
if command -v raspi-config > /dev/null 2>&1; then sysrun $SUDO raspi-config nonint do_wifi_country "$WIFI_COUNTRY"; fi
sysrun $SUDO rfkill unblock wifi
if command -v nmcli > /dev/null 2>&1; then sysrun $SUDO nmcli radio wifi on; fi

# ---------------------------------------------------------------- 2. power saving off
log "Disabling Wi-Fi power saving"
writefile /etc/NetworkManager/conf.d/99-mirror-wifi.conf 644 <<'CONF'
# Managed by smart-mirror (scripts/setup-wifi.sh). 2 = disable Wi-Fi power saving (default for every Wi-Fi connection).
[connection]
wifi.powersave = 2
CONF
if [ "$DRY_RUN" != "1" ] && [ -z "$ROOT" ] && command -v nmcli > /dev/null 2>&1; then
	$SUDO nmcli general reload conf > /dev/null 2>&1 || true
	# Existing saved networks may carry an explicit setting: fix those too (skip AP-mode profiles).
	while read -r uuid; do
		[ -n "$uuid" ] || continue
		[ "$(nmcli -g 802-11-wireless.mode connection show uuid "$uuid" 2> /dev/null)" = "ap" ] && continue
		$SUDO nmcli connection modify uuid "$uuid" 802-11-wireless.powersave 2 || true
	done < <(nmcli -t -f UUID,TYPE connection show 2> /dev/null | awk -F: '$2=="802-11-wireless"{print $1}')
	# Right now, for the running interface(s).
	for dev in $(iw dev 2> /dev/null | awk '$1=="Interface"{print $2}'); do $SUDO iw dev "$dev" set power_save off || true; done
else
	echo "[skip] reload NetworkManager config; set power_save off on existing connections and interfaces"
fi

# ---------------------------------------------------------------- 3. setup hotspot (comitup)
if [ "$WIFI_HOTSPOT" != "yes" ]; then
	log "Skipping the setup hotspot (WIFI_HOTSPOT=$WIFI_HOTSPOT)"
else
	log "Setting up the Wi-Fi setup hotspot (comitup)"
	if [ -z "$ROOT" ] && [ "$DRY_RUN" != "1" ] && ! systemctl is-active --quiet NetworkManager; then
		warn "NetworkManager isn't running (comitup needs it); skipping the hotspot. Wi-Fi power-save/country settings were still applied."
	else
		if [ "$DRY_RUN" = "1" ] || [ -n "$ROOT" ]; then
			echo "[skip] apt-get install -y comitup   (a policy-rc.d guard stops it starting mid-install: it would re-home wlan0 and drop an SSH session running over Wi-Fi)"
		else
			printf '#!/bin/sh\nexit 101\n' | $SUDO tee /usr/sbin/policy-rc.d > /dev/null && $SUDO chmod +x /usr/sbin/policy-rc.d
			trap '$SUDO rm -f /usr/sbin/policy-rc.d' EXIT
			$SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends comitup wireless-regdb iw rfkill
			$SUDO rm -f /usr/sbin/policy-rc.d; trap - EXIT
		fi
		# Keep the hotspot password across re-runs; otherwise make a new one (12 hex chars; WPA2 needs 8-63).
		PW=""
		[ -f "$ROOT/etc/comitup.conf" ] && PW="$(sed -n 's/^ap_password:[[:space:]]*//p' "$ROOT/etc/comitup.conf" 2> /dev/null | tail -1 || true)"
		[ "${#PW}" -ge 8 ] || PW="$(head -c 6 /dev/urandom | od -An -tx1 | tr -d ' \n')"
		writefile /etc/comitup.conf 600 <<CONF
# Managed by smart-mirror (scripts/setup-wifi.sh); re-run that script rather than editing, or reboot after editing.
# The hotspot appears only when no known Wi-Fi network can be joined. The password keeps neighbours out.
ap_name: mirror-setup-<nnn>
ap_password: $PW
external_callback: /usr/local/bin/comitup-callback
CONF
		writefile /usr/local/bin/comitup-callback 755 < "$REPO_DIR/scripts/comitup-callback"
		# Root-owned copies (never run a user-writable script as root). comitup is NOT enabled at boot: on its own it
		# broadcasts regardless of Ethernet. The guard starts it only when there is no network at all.
		writefile /usr/local/sbin/mirror-wifi-guard 755 < "$REPO_DIR/scripts/wifi-guard.sh"
		writefile /etc/systemd/system/mirror-wifi-guard.service 644 < "$REPO_DIR/scripts/mirror-wifi-guard.service"
		sysrun $SUDO systemctl daemon-reload
		sysrun $SUDO systemctl disable comitup.service
		sysrun $SUDO systemctl enable --now mirror-wifi-guard.service
		if [ "$DRY_RUN" = "1" ]; then
			echo "Setup hotspot: SSID mirror-setup-<3 digits>; a random password is generated on a real run."
		else
			echo "Setup hotspot: SSID mirror-setup-<3 digits>, password: $PW (also shown on the mirror's screen when it appears; later: sudo grep ap_password /etc/comitup.conf)."
		fi
		echo "The hotspot exists ONLY when there is no Ethernet and no Wi-Fi connection (checked every 5 s; it waits 60 s after boot first)."
		echo "Watch the guard decide: journalctl -u mirror-wifi-guard -f"
	fi
fi
log "Wi-Fi setup done. Check it any time with: ~/smart-mirror/scripts/wifi-status.sh"
