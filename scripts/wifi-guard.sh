#!/usr/bin/env bash
# Mirror Wi-Fi guard (systemd service; installed root-owned to /usr/local/sbin/mirror-wifi-guard by setup-wifi.sh).
# Decides when the setup hotspot (comitup) may exist. The rule:
#   * Ethernet connected            -> the hotspot is NEVER up (comitup stopped, hotspot connection taken down).
#   * Wi-Fi connected (as a client) -> nothing to do.
#   * neither, for GUARD_GRACE secs -> start comitup (hotspot + captive portal), so a new network can be joined.
# comitup itself ignores Ethernet and starts a hotspot at boot, so it is NOT enabled at boot; only this guard starts it.
# Env: GUARD_GRACE (default 60 s)  GUARD_INTERVAL (5 s)  GUARD_HOTSPOT_PREFIX (mirror-setup-)  GUARD_ONCE=1 (one pass, tests)
#      GUARD_ASSUME_SECS (tests: pretend this long without a connection)  MIRROR_STATE_DIR (/run/smart-mirror)
set -u
GRACE="${GUARD_GRACE:-60}"; INTERVAL="${GUARD_INTERVAL:-5}"; PREFIX="${GUARD_HOTSPOT_PREFIX:-mirror-setup-}"
STATE_DIR="${MIRROR_STATE_DIR:-/run/smart-mirror}"

# decide ETH WIFI COMITUP HOTSPOT SECS GRACE   (each flag 0|1)  ->  start | stop | none
decide () {
	local eth="$1" wifi="$2" cu="$3" hs="$4" secs="$5" grace="$6"
	if [ "$eth" = "1" ]; then
		if [ "$cu" = "1" ] || [ "$hs" = "1" ]; then echo stop; else echo none; fi
		return
	fi
	if [ "$wifi" = "1" ] || [ "$cu" = "1" ]; then echo none; return; fi
	if [ "$secs" -ge "$grace" ]; then echo start; else echo none; fi
}

active_wifi_names () { # names of active Wi-Fi connections (nmcli escapes ':' in names as '\:')
	nmcli -t -f NAME,TYPE connection show --active 2> /dev/null | grep ':802-11-wireless$' | sed 's/:802-11-wireless$//; s/\\:/:/g'
}
probe_eth () { if nmcli -t -f TYPE,STATE device 2> /dev/null | grep -qx 'ethernet:connected'; then echo 1; else echo 0; fi; }
probe_wifi () { if active_wifi_names | grep -qv "^$PREFIX"; then echo 1; else echo 0; fi; } # a client connection, not our own hotspot
probe_hotspot () { if active_wifi_names | grep -q "^$PREFIX"; then echo 1; else echo 0; fi; }
probe_comitup () { if systemctl is-active --quiet comitup.service; then echo 1; else echo 0; fi; }

stop_hotspot () {
	systemctl stop comitup.service comitup-web.service > /dev/null 2>&1
	# comitup's shutdown deliberately leaves the network as-is, so take the hotspot down ourselves.
	active_wifi_names | grep "^$PREFIX" | while IFS= read -r name; do nmcli connection down id "$name" > /dev/null 2>&1; done
	for c in "ip filter COMITUP-OUT" "ip nat COMITUP-FWD"; do # leftovers of comitup's firewall rules
		nft flush chain $c > /dev/null 2>&1; nft delete chain $c > /dev/null 2>&1
	done
	rm -f "$STATE_DIR/wifi.json" # hides the on-screen banner
}

since=""; last=""
tick () {
	local eth wifi cu hs now secs action
	eth="$(probe_eth)"; wifi="$(probe_wifi)"; cu="$(probe_comitup)"; hs="$(probe_hotspot)"
	now="$(date +%s)"
	if [ "$eth" = "0" ] && [ "$wifi" = "0" ]; then [ -n "$since" ] || since="$now"; secs=$((now - since)); else since=""; secs=0; fi
	[ -n "${GUARD_ASSUME_SECS:-}" ] && secs="$GUARD_ASSUME_SECS"
	action="$(decide "$eth" "$wifi" "$cu" "$hs" "$secs" "$GRACE")"
	case "$action" in
		stop) stop_hotspot ;;
		start) systemctl start comitup.service ;;
	esac
	if [ "$last" != "$eth$wifi$cu$hs$action" ]; then # log changes only
		echo "ethernet=$eth wifi-client=$wifi comitup=$cu hotspot=$hs no-network-for=${secs}s -> $action"
		last="$eth$wifi$cu$hs$action"
	fi
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
	if [ "${GUARD_ONCE:-0}" = "1" ]; then tick; exit 0; fi
	while true; do tick; sleep "$INTERVAL"; done
fi
