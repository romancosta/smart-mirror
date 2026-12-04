#!/usr/bin/env bash
# Overheat guard: run every 5 minutes by mirror-heat-guard.timer (as root). Reads the Pi's CPU temperature and, if it is
# at or above HEAT_LIMIT_C (default 85°C, where the Pi is past its own throttling and at its rated maximum), checks again
# after HEAT_RECHECK_SEC seconds. Still too hot → logs why and powers the Pi off cleanly. One bad reading never shuts it down.
# Every check is logged to the journal (journalctl -u mirror-heat-guard); warnings and shutdowns also go to HEAT_LOG,
# which survives a reboot so you can see afterwards why the mirror went dark.
set -uo pipefail
LIMIT="${HEAT_LIMIT_C:-85}"
WARN_AT="${HEAT_WARN_C:-80}"
RECHECK="${HEAT_RECHECK_SEC:-30}"
TEMP_FILE="${HEAT_TEMP_FILE:-/sys/class/thermal/thermal_zone0/temp}"
LOG="${HEAT_LOG:-/var/log/mirror-heat-guard.log}"
POWEROFF="${HEAT_POWEROFF_CMD:-systemctl poweroff}"

note () { local msg="$*"; echo "$msg"; printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$msg" >> "$LOG" 2> /dev/null || true; }

# Whole degrees C from the kernel's millidegree reading; empty if unreadable.
read_temp () {
	local raw
	raw="$(cat "$TEMP_FILE" 2> /dev/null)" || return 1
	[[ "$raw" =~ ^-?[0-9]+$ ]] || return 1
	echo $(( raw / 1000 ))
}

t="$(read_temp)" || { echo "Can't read the temperature from $TEMP_FILE; doing nothing."; exit 0; }

if [ "$t" -lt "$WARN_AT" ]; then echo "CPU ${t}°C (OK; shutdown at ${LIMIT}°C)"; exit 0; fi
if [ "$t" -lt "$LIMIT" ]; then note "WARNING: CPU ${t}°C is hot (the Pi slows itself down from 80°C; shutdown at ${LIMIT}°C)"; exit 0; fi

note "CPU ${t}°C is at/over the ${LIMIT}°C limit; re-checking in ${RECHECK}s before shutting down"
sleep "$RECHECK"
t2="$(read_temp)" || t2="$t"
if [ "$t2" -lt "$LIMIT" ]; then note "CPU back to ${t2}°C; no shutdown"; exit 0; fi

note "SHUTDOWN: CPU still ${t2}°C (limit ${LIMIT}°C). Powering off to protect the Pi. Let the mirror cool, then unplug and replug it to start again."
sync
# shellcheck disable=SC2086  # POWEROFF is a command line
exec $POWEROFF
