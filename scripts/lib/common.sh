#!/usr/bin/env bash
# Shared helpers for install.sh / update.sh / display scripts. Source this; don't execute it.
# Honors: DRY_RUN=1 (print system-changing commands instead of running them), ASSUME_YES=1 (take defaults).

log () { printf '\033[1;36m==>\033[0m %s\n' "$*"; }
warn () { printf '\033[1;33mWARN:\033[0m %s\n' "$*" >&2; }
die () { printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2; exit 1; }

# Run a system-changing command, or just print it in dry-run mode.
run () {
	if [ "${DRY_RUN:-0}" = "1" ]; then printf '[dry-run] %s\n' "$*"; else "$@"; fi
}

# ask VAR "Question" "default" — keeps a preset non-empty $VAR (env override); else prompts; non-interactive → default.
ask () {
	local var="$1" prompt="$2" def="${3:-}" reply=""
	if [ -n "${!var:-}" ]; then return 0; fi
	if [ "${ASSUME_YES:-0}" = "1" ] || [ ! -t 0 ]; then printf -v "$var" '%s' "$def"; return 0; fi
	read -r -p "$prompt [${def}]: " reply
	printf -v "$var" '%s' "${reply:-$def}"
}

# ask_secret VAR "Question" — hidden input, empty allowed; skipped when non-interactive or already set.
# For keys and tokens: whatever a paste brings along that no key contains (spaces, a carriage return from a Windows
# terminal, terminal paste markers) is dropped, and the length is shown so you can tell the paste arrived.
ask_secret () {
	local var="$1" prompt="$2" reply=""
	if [ -n "${!var:-}" ]; then return 0; fi
	if [ "${ASSUME_YES:-0}" = "1" ] || [ ! -t 0 ]; then printf -v "$var" '%s' ""; return 0; fi
	read -r -s -p "$prompt: " reply; echo
	reply="$(clean_secret "$reply")"
	if [ -n "$reply" ]; then echo "  (got it: ${#reply} characters)"; else echo "  (nothing pasted)"; fi
	printf -v "$var" '%s' "$reply"
}

# clean_secret TEXT — TEXT without bracketed-paste markers, whitespace or control characters.
clean_secret () {
	local s="$1"
	s="${s//$'\e[200~'/}"; s="${s//$'\e[201~'/}"
	printf '%s' "$s" | tr -d '[:space:][:cntrl:]'
}

# describe_secret TEXT — what's wrong with a key, without showing it: its length and the odd characters' kinds.
describe_secret () {
	local s="$1" odd
	odd="$(printf '%s' "$s" | tr -d 'A-Za-z0-9_-' | LC_ALL=C od -An -c | tr -s ' \n' ' ' | sed 's/^ //; s/ $//')"
	printf '%s characters; unexpected: %s' "${#s}" "${odd:-none}"
}

# managed_block FILE TAG  (block text on stdin) — insert or replace a marked block; everything else is untouched.
# Set SUDO=sudo for root-owned files.
managed_block () {
	local file="$1" tmp begin="# >>> $2 >>>" end="# <<< $2 <<<"
	tmp="$(mktemp)"
	{ cat; } > "$tmp.block"
	if [ -f "$file" ]; then
		awk -v b="$begin" -v e="$end" '$0==b{skip=1;next} $0==e{skip=0;next} !skip' "$file" > "$tmp"
	else
		: > "$tmp"
	fi
	{ cat "$tmp"; [ -s "$tmp" ] && [ -n "$(tail -c1 "$tmp")" ] && echo; printf '%s\n' "$begin"; cat "$tmp.block"; printf '%s\n' "$end"; } > "$tmp.out"
	${SUDO:-} mkdir -p "$(dirname "$file")"
	${SUDO:-} cp "$tmp.out" "$file"
	rm -f "$tmp" "$tmp.block" "$tmp.out"
}

# cmdline_set FILE PARAM — ensure a kernel parameter is on the (single-line) cmdline.txt.
# "video=HDMI-A-1:..." replaces only an existing video= entry for the same connector; "key=val" replaces key=; bare flags are added once.
cmdline_set () {
	local file="$1" param="$2" line key tok out=""
	line="$(tr '\n' ' ' < "$file")"
	key="${param%%=*}"
	[ "$key" = "video" ] && key="${param%%:*}:"
	[[ "$param" == *=* ]] || key="$param"
	for tok in $line; do
		if [[ "$param" == *=* && "$tok" == "$key"* ]]; then continue; fi
		[ "$tok" = "$param" ] && continue
		out+="$tok "
	done
	out+="$param"
	printf '%s\n' "$out" | ${SUDO:-} tee "$file" > /dev/null
}

# config_txt_set FILE KEY=VALUE — ensure a firmware setting in config.txt (e.g. dtparam=audio=on). An existing line for
# the same key with another value (dtparam=audio=off) is replaced in place; otherwise the setting is appended under
# [all] (adding that header if the file ends in a conditional section like [pi4]). Idempotent. Set SUDO=sudo for /boot.
config_txt_set () {
	local file="$1" setting="$2" key last tmp
	key="${setting%=*}="
	if grep -q "^${key}" "$file" && grep "^${key}" "$file" | grep -qvxF "$setting"; then
		tmp="$(mktemp)"
		awk -v k="$key" -v s="$setting" 'index($0, k) == 1 { print s; next } { print }' "$file" > "$tmp"
	elif grep -qxF "$setting" "$file"; then
		return 0
	else
		tmp="$(mktemp)"
		cp "$file" "$tmp"
		[ -s "$tmp" ] && [ -n "$(tail -c1 "$tmp")" ] && echo >> "$tmp"
		last="$(grep -E '^\[' "$file" | tail -1 || true)"
		[ -z "$last" ] || [ "$last" = "[all]" ] || echo "[all]" >> "$tmp"
		echo "$setting" >> "$tmp"
	fi
	${SUDO:-} cp "$tmp" "$file"
	rm -f "$tmp"
}

# env_get FILE KEY / env_set FILE KEY VALUE — simple KEY=VALUE store (the repo's gitignored .env), mode 600.
env_get () {
	[ -f "$1" ] || return 0
	sed -n "s/^$2=//p" "$1" | tail -1 | sed -e "s/^'\(.*\)'$/\1/" -e 's/^"\(.*\)"$/\1/'
}
env_set () {
	local file="$1" key="$2" val="$3" tmp
	tmp="$(mktemp)"
	[ -f "$file" ] && grep -v "^$key=" "$file" > "$tmp" || true
	printf "%s='%s'\n" "$key" "${val//\'/}" >> "$tmp"
	cp "$tmp" "$file"; rm -f "$tmp"; chmod 600 "$file"
}

# Locate the boot partition files (Bookworm+: /boot/firmware).
boot_file () {
	if [ -f "/boot/firmware/$1" ]; then echo "/boot/firmware/$1"; elif [ -f "/boot/$1" ]; then echo "/boot/$1"; fi
}

# First package from the argument list that exists in the apt cache (handles t64 renames).
pkg_pick () {
	local p
	for p in "$@"; do if apt-cache show "$p" > /dev/null 2>&1; then echo "$p"; return 0; fi; done
	return 1
}
