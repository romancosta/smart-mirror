#!/usr/bin/env bash
# One-shot health report for the mirror: version, process, clock, network, each data source, recent module errors,
# why each module's data is stale, and Pi health. Paste the whole output when asking for help.
#   ~/smart-mirror/scripts/diagnose.sh
set -u
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MM_DIR="${MM_DIR:-$HOME/MagicMirror}"
h () { printf '\n== %s\n' "$*"; }
have () { command -v "$1" > /dev/null 2>&1; }

h "version"
echo "repo:   $(git -C "$REPO_DIR" log -1 --format='%h %s (%cr)' 2> /dev/null) on branch $(git -C "$REPO_DIR" rev-parse --abbrev-ref HEAD 2> /dev/null)"
echo "behind: $(git -C "$REPO_DIR" fetch -q origin 2> /dev/null && git -C "$REPO_DIR" rev-list --count "HEAD..@{u}" 2> /dev/null || echo '?') commit(s) on origin (run ~/smart-mirror/update.sh if > 0)"
echo "MM:     $(git -C "$MM_DIR" describe --tags 2> /dev/null)   node: $(node -v 2> /dev/null)   python: $(python3 --version 2> /dev/null)"

h "process"
if have pm2; then pm2 status 2> /dev/null | sed 's/\x1b\[[0-9;]*m//g' | head -8; else echo "pm2 not found"; fi

h "clock (a wrong clock breaks HTTPS)"
date; have timedatectl && timedatectl 2> /dev/null | grep -E "Time zone|synchronized"

h "network"
ip -brief addr 2> /dev/null | grep -v '^lo'
have nmcli && nmcli -t -f DEVICE,TYPE,STATE,CONNECTION device 2> /dev/null | grep -v -E '^(lo|p2p)'
ping -c1 -W3 1.1.1.1 > /dev/null 2>&1 && echo "internet (1.1.1.1): ok" || echo "internet (1.1.1.1): FAILED"
getent hosts site.api.espn.com > /dev/null && echo "DNS: ok" || echo "DNS: FAILED (site.api.espn.com)"

h "data sources (HTTP code, seconds)"
probe () { printf '%-9s %s\n' "$1" "$(curl -s -o /dev/null -m 20 -w '%{http_code}  %{time_total}s' -A 'Mozilla/5.0 smart-mirror-diagnose' -H 'Accept: application/json' "$2" 2>&1 || echo 'curl failed')"; }
probe "NWS" "https://api.weather.gov/points/26.007,-80.1219"
probe "ESPN-sprt" "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/14/schedule"
probe "ESPN-soc" "https://site.api.espn.com/apis/site/v2/sports/soccer/all/teams/360/schedule"
probe "ESPN-tbl" "https://site.api.espn.com/apis/v2/sports/basketball/nba/standings"
probe "ESPN-fbb" "https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/2027/segments/0/leagues/153490?view=mTeam"
probe "NOAA" "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=predictions&station=8722979&date=today&datum=MLLW&time_zone=lst_ldt&units=english&interval=hilo&format=json&application=smart_mirror"
probe "Nasdaq" "https://api.nasdaq.com/api/quote/UNH/info?assetclass=stocks"
probe "News-BBC" "https://feeds.bbci.co.uk/news/world/rss.xml"
probe "News-NBC6" "https://www.nbcmiami.com/news/local/feed/"
probe "Phone pg" "http://localhost:8080/control/api/state"
[ -f "$REPO_DIR/data/settings.json" ] && echo "phone-page settings: $(tr -d '\n ' < "$REPO_DIR/data/settings.json" | cut -c1-200)"

h "why each module is stale (last success / last error, from the module caches)"
node - "$REPO_DIR" << 'JS' 2> /dev/null || echo "(node unavailable)"
const fs = require("fs"), path = require("path");
const repo = process.argv[2];
for (const mod of ["MMM-TeamSchedule", "MMM-TeamDetail", "MMM-Stock", "MMM-Tides", "MMM-Fantasy", "MMM-CenterNews"]) {
	const dir = path.join(repo, "modules", mod, "cache");
	let files = []; try { files = fs.readdirSync(dir); } catch { console.log(`${mod}: no cache yet (never completed a fetch)`); continue; }
	for (const f of files) {
		const j = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
		const states = j.lastSuccess !== undefined || j.lastAttempt !== undefined ? { [mod]: j } : j; // sports keeps one entry per team
		for (const [k, s] of Object.entries(states)) console.log(`${mod} ${k}: ok=${s.lastSuccess || "never"} tried=${s.lastAttempt || "never"} error=${s.lastError || "none"}`);
	}
}
JS

h "recent module log lines (errors/warnings)"
if have pm2; then pm2 logs magicmirror --lines 400 --nostream 2> /dev/null | sed 's/\x1b\[[0-9;]*m//g' | grep -E "MMM-|weathergov|ERROR|WARN" | grep -v "Module helper loaded\|Connecting socket" | tail -25; fi

h "audio (mirror speakers on the 3.5 mm jack, card Headphones)"
if have aplay; then aplay -l 2> /dev/null | grep '^card' || echo "no sound cards found"; else echo "aplay not found (sudo apt-get install -y alsa-utils)"; fi
if have amixer; then echo "Headphones PCM (mapped -M): $(amixer -c Headphones -M sget PCM 2> /dev/null | grep -o '\[[0-9]*%\].*' | head -1 || true)"; fi
id -nG | tr ' ' '\n' | grep -qx audio && echo "user $(id -un) in audio group: yes" || echo "user $(id -un) in audio group: NO (run ~/smart-mirror/scripts/setup-audio.sh, then log in again)"
CFG_TXT=/boot/firmware/config.txt; [ -f "$CFG_TXT" ] || CFG_TXT=/boot/config.txt
grep -qx 'dtparam=audio=on' "$CFG_TXT" 2> /dev/null && echo "dtparam=audio=on: yes" || echo "dtparam=audio=on: NO (3.5 mm jack off; run ~/smart-mirror/scripts/setup-audio.sh and reboot)"
grep -q 'CARD=Headphones' /etc/asound.conf 2> /dev/null && echo "ALSA default: Headphones (/etc/asound.conf)" || echo "ALSA default: not set to Headphones (/etc/asound.conf missing or different)"
echo "volume saved in .env: $(sed -n "s/^MIRROR_VOLUME=//p" "$REPO_DIR/.env" 2> /dev/null | tr -d "'" || true)"

h "Pi health"
have vcgencmd && { vcgencmd get_throttled; vcgencmd measure_temp; }
df -h / | tail -1; free -m | sed -n 2p
echo; echo "(end of report)"
