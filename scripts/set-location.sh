#!/usr/bin/env bash
# Move the mirror to another US ZIP: updates weather coordinates and the NOAA tide station.
#   ~/smart-mirror/scripts/set-location.sh      (or: ZIP=33019 scripts/set-location.sh)
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$REPO_DIR/scripts/lib/common.sh"
source "$REPO_DIR/scripts/lib/edit-config.sh"
ZIP="${ZIP:-}"
ask ZIP "US ZIP code" "33019"
[[ "$ZIP" =~ ^[0-9]{5}$ ]] || die "ZIP must be 5 digits"
geo="$(curl -fsS "https://api.zippopotam.us/us/$ZIP")" || die "ZIP $ZIP not found"
read -r LAT LON NAME < <(node -e 'const p=JSON.parse(process.argv[1]).places[0];console.log(p.latitude,p.longitude,p["place name"].replace(/ /g,"_"))' "$geo")
NAME="${NAME//_/ }"
log "$ZIP = $NAME at $LAT, $LON"
cfg_set_location "$LAT" "$LON" "$NAME"
log "Nearest NOAA tide stations (open-ocean beach stations are usually best for 'high tide at the beach'):"
mapfile -t ST < <(node "$REPO_DIR/scripts/lib/nearest-station.js" "$LAT" "$LON" 6)
if [ "${#ST[@]}" -eq 0 ]; then warn "No tide stations found (inland?). Tide module left unchanged."; else
	i=1; for s in "${ST[@]}"; do IFS=$'\t' read -r id nm dist ty <<< "$s"; printf '  %d) %s  %s  (%s km, %s)\n' "$i" "$id" "$nm" "$dist" "$ty"; i=$((i + 1)); done
	PICK="${PICK:-}"; ask PICK "Which station number" "1"
	IFS=$'\t' read -r id nm _ _ <<< "${ST[$((PICK - 1))]}"
	cfg_set_station "$id" "${nm%%,*}"
	log "Tide station set to $id (${nm%%,*})"
fi
command -v pm2 > /dev/null && pm2 restart magicmirror > /dev/null && log "Restarted."
