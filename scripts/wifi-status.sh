#!/usr/bin/env bash
# One-screen Wi-Fi health check: network, signal strength with a plain-English rating, speed, power saving,
# regulatory country and setup-hotspot state.   ~/smart-mirror/scripts/wifi-status.sh   (add -w to refresh every 2 s)
set -u

# rate_signal <dBm> -> "excellent" ... "very weak"
rate_signal () {
	local s="$1"
	if [ "$s" -ge -50 ]; then echo "excellent"
	elif [ "$s" -ge -60 ]; then echo "very good"
	elif [ "$s" -ge -67 ]; then echo "good (fine for streaming)"
	elif [ "$s" -ge -70 ]; then echo "fair (may stutter)"
	elif [ "$s" -ge -80 ]; then echo "weak (expect dropouts)"
	else echo "very weak"; fi
}

report () {
	local dev link sig ssid
	dev="$(iw dev 2> /dev/null | awk '$1=="Interface"{print $2; exit}')"
	[ -n "$dev" ] || { echo "No Wi-Fi interface found."; return 1; }
	link="$(iw dev "$dev" link 2> /dev/null)"
	if grep -q "Not connected" <<< "$link" || [ -z "$link" ]; then
		echo "Wi-Fi ($dev): not connected"
	else
		ssid="$(sed -n 's/^[[:space:]]*SSID: //p' <<< "$link")"
		sig="$(sed -n 's/.*signal: \(-[0-9]*\) dBm.*/\1/p' <<< "$link")"
		echo "Network:       $ssid"
		[ -n "$sig" ] && echo "Signal:        $sig dBm: $(rate_signal "$sig")"
		echo "Speed:         $(sed -n 's/.*tx bitrate: //p' <<< "$link" | head -1)"
		echo "Frequency:     $(sed -n 's/.*freq: //p' <<< "$link" | head -1) MHz"
	fi
	echo "Power saving:  $(iw dev "$dev" get power_save 2> /dev/null | sed 's/Power save: //') (want: off)"
	echo "Country:       $(iw reg get 2> /dev/null | sed -n 's/^country \([A-Z0-9]*\):.*/\1/p' | head -1) (want: US)"
	echo "Address:       $(hostname -I 2> /dev/null)"
	if [ -f /run/smart-mirror/wifi.json ]; then
		echo "Setup hotspot: $(sed -n 's/.*"state":"\([A-Z]*\)".*/\1/p' /run/smart-mirror/wifi.json) (comitup)"
	fi
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
	if [ "${1:-}" = "-w" ]; then while true; do clear; report; sleep 2; done; else report; fi
fi
