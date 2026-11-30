#!/usr/bin/env bash
# In-place edits of config/config.js for the common changes. Source this; set CONFIG_FILE to override the target.
CONFIG_FILE="${CONFIG_FILE:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)/config/config.js}"

_esc () { printf '%s' "$1" | sed -e 's/[\/&|]/\\&/g' -e 's/"/\\"/g'; }

cfg_set_ticker () { # SYMBOL
	local t; t="$(printf '%s' "$1" | tr '[:lower:]' '[:upper:]' | tr -cd 'A-Z0-9.-')"
	[ -n "$t" ] || { echo "empty ticker" >&2; return 1; }
	sed -i -E "s|^(\s*symbol: )\"[^\"]*\"|\1\"$t\"|; s|^(\s*name: )\"[^\"]*\"(,?\s*)$|\1\"$t\"\2|" "$CONFIG_FILE"
}

cfg_set_location () { # LAT LON NAME
	[[ "$1" =~ ^-?[0-9]+(\.[0-9]+)?$ && "$2" =~ ^-?[0-9]+(\.[0-9]+)?$ ]] || { echo "bad coordinates" >&2; return 1; }
	sed -i -E "s|^(\s*lat: )-?[0-9.]+|\1$1|; s|^(\s*lon: )-?[0-9.]+|\1$2|; s|^(\s*locationName: )\"[^\"]*\"|\1\"$(_esc "$3")\"|" "$CONFIG_FILE"
}

cfg_set_station () { # ID NAME
	[[ "$1" =~ ^[0-9]+$ ]] || { echo "bad station id" >&2; return 1; }
	sed -i -E "s|^(\s*station: )\"[^\"]*\"|\1\"$1\"|; s|^(\s*stationName: )\"[^\"]*\"|\1\"$(_esc "$2")\"|" "$CONFIG_FILE"
}
