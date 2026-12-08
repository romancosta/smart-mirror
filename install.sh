#!/usr/bin/env bash
# Mirror installer for a FRESH Raspberry Pi OS Lite (64-bit, Trixie) on a Pi 4. Safe to re-run.
#   ~/smart-mirror/install.sh            interactive (a few questions, all with defaults)
#   ~/smart-mirror/install.sh --yes      accept every default / env override, no questions
#   ~/smart-mirror/install.sh --dry-run  show what it would do without changing anything (works on any Linux)
# Env overrides: MIRROR_HOSTNAME  MIRROR_ROTATION(0|90|180|270)  FORCE_HDMI(yes|no)  FINNHUB_API_KEY  WIFI_COUNTRY(US)  WIFI_HOTSPOT(yes|no)
#                MIRROR_VOLUME(0-100, speaker volume on the mapped scale; default 55, or the value saved in .env)
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib/common.sh
source "$REPO_DIR/scripts/lib/common.sh"
# shellcheck source=scripts/lib/audio.sh
source "$REPO_DIR/scripts/lib/audio.sh" # AUDIO_DEFAULT_VOLUME, volume_valid
# shellcheck source=versions.env
source "$REPO_DIR/versions.env"

DRY_RUN=0; ASSUME_YES=0
for a in "$@"; do
	case "$a" in
		--yes|-y) ASSUME_YES=1 ;;
		--dry-run) DRY_RUN=1 ;;
		-h|--help) sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
		*) die "unknown option: $a" ;;
	esac
done
export DRY_RUN ASSUME_YES

ENV_FILE="$REPO_DIR/.env"
USER_NAME="$(id -un)"
SUDO=sudo
if [ "$(id -u)" -eq 0 ]; then
	if [ "$DRY_RUN" = "1" ]; then warn "dry-run as root (a real run must be your normal user)"; else die "Run as your normal user (admin), not root; the script uses sudo where needed."; fi
fi

# ---------------------------------------------------------------- 0. preflight
log "Preflight"
if [ "$DRY_RUN" = "1" ]; then
	warn "dry-run: preflight problems are reported but not fatal, and nothing is changed"
fi
problem () { if [ "$DRY_RUN" = "1" ]; then warn "$*"; else die "$*"; fi; }
[ "$(uname -m)" = "aarch64" ] || problem "This needs a 64-bit OS (aarch64); got $(uname -m). Flash 'Raspberry Pi OS Lite (64-bit)'."
. /etc/os-release 2>/dev/null || true
case "${VERSION_CODENAME:-}" in trixie|bookworm) ;; *) problem "Tested on Debian trixie (Pi OS 2026). Found: ${PRETTY_NAME:-unknown}." ;; esac
command -v sudo > /dev/null || problem "sudo not found"
if [ "$DRY_RUN" != "1" ]; then
	sudo -v || die "sudo needs your password"
	curl -fsS -o /dev/null --max-time 15 https://deb.nodesource.com || die "No internet (is Ethernet plugged in?)"
fi

# ---------------------------------------------------------------- 1. questions
log "A few questions (press Enter to accept the [default])"
MIRROR_HOSTNAME="${MIRROR_HOSTNAME:-}"; MIRROR_ROTATION="${MIRROR_ROTATION:-$(env_get "$ENV_FILE" MIRROR_ROTATION)}"
CUR_HOST="$(hostname)"; [ "$CUR_HOST" = "raspberrypi" ] && CUR_HOST="mirror"
ask MIRROR_HOSTNAME "Hostname for this Pi (phone URL becomes http://<hostname>.local:8080/remote.html)" "$CUR_HOST"
cat <<'TXT'
Rotation of the picture so it is upright when hung in PORTRAIT:
  90  = the panel's original LEFT edge ends up on top   (default; most likely)
  270 = the panel's original RIGHT edge ends up on top
  0   = no rotation (landscape, for bench testing)
Wrong? You can flip it later in 10 seconds (README: "Rotation is wrong").
TXT
ask MIRROR_ROTATION "Rotation (0/90/180/270)" "90"
case "$MIRROR_ROTATION" in 0|90|180|270) ;; *) die "Rotation must be 0, 90, 180 or 270";; esac
FORCE_HDMI="${FORCE_HDMI:-}"
echo "LVDS controller boards often don't report their screen to the Pi, which gives 'no signal'."
ask FORCE_HDMI "Force HDMI-A-1 (HDMI0) to 1920x1080@60? (yes/no)" "yes"
WIFI_COUNTRY="${WIFI_COUNTRY:-US}"; WIFI_HOTSPOT="${WIFI_HOTSPOT:-}"
echo "Wi-Fi: the country is set to $WIFI_COUNTRY and power saving is turned off. A setup hotspot lets you join a new network from your phone (no keyboard); it exists only when there is no Ethernet and no Wi-Fi connection."
ask WIFI_HOTSPOT "Install the Wi-Fi setup hotspot? (yes/no)" "yes"
MIRROR_VOLUME="${MIRROR_VOLUME:-$(env_get "$ENV_FILE" MIRROR_VOLUME)}"; MIRROR_VOLUME="${MIRROR_VOLUME:-$AUDIO_DEFAULT_VOLUME}"
volume_valid "$MIRROR_VOLUME" || die "MIRROR_VOLUME must be a whole number from 0 to 100 (got '$MIRROR_VOLUME')"
MIRROR_VOLUME="$((10#$MIRROR_VOLUME))"
FINNHUB_API_KEY="${FINNHUB_API_KEY:-$(env_get "$ENV_FILE" FINNHUB_API_KEY)}"
if [ -z "$FINNHUB_API_KEY" ]; then
	echo "Optional: a free Finnhub key is only a 3rd-tier stock fallback. Get one at https://finnhub.io/register (dashboard -> API key)."
	ask_secret FINNHUB_API_KEY "Finnhub API key (just press Enter to skip)"
fi

# ---------------------------------------------------------------- 2. hostname
if [ "$(hostname)" != "$MIRROR_HOSTNAME" ]; then
	log "Setting hostname to $MIRROR_HOSTNAME"
	run sudo hostnamectl set-hostname "$MIRROR_HOSTNAME"
	if [ "$DRY_RUN" != "1" ]; then
		sudo sed -i "s/^127\.0\.1\.1.*/127.0.1.1\t$MIRROR_HOSTNAME/" /etc/hosts
		grep -q "^127\.0\.1\.1" /etc/hosts || echo -e "127.0.1.1\t$MIRROR_HOSTNAME" | sudo tee -a /etc/hosts > /dev/null
	fi
fi

# ---------------------------------------------------------------- 3. system packages
log "Installing system packages"
run sudo apt-get update -y
PKGS=(git curl ca-certificates python3 unattended-upgrades avahi-daemon labwc wlr-randr wlopm fonts-dejavu-core fonts-roboto alsa-utils
	libnss3 libxss1 libgbm1 libxkbcommon0 libdrm2 libxtst6 libnotify4 libsecret-1-0 xdg-utils)
if [ "$DRY_RUN" = "1" ]; then
	PKGS+=(libgtk-3-0t64 libasound2t64 libatk-bridge2.0-0t64 libcups2t64)
else
	# t64 names on trixie, plain names on bookworm.
	for group in "libgtk-3-0t64 libgtk-3-0" "libasound2t64 libasound2" "libatk-bridge2.0-0t64 libatk-bridge2.0-0" "libcups2t64 libcups2"; do
		# shellcheck disable=SC2086
		PKGS+=("$(pkg_pick $group)") || die "No package found for: $group"
	done
fi
run sudo DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "${PKGS[@]}"
run sudo systemctl enable --now avahi-daemon
# Automatic Debian security updates (daily); no reboots are forced.
if [ "$DRY_RUN" = "1" ]; then echo "[dry-run] enable unattended security upgrades"; else
	printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' | sudo tee /etc/apt/apt.conf.d/20auto-upgrades > /dev/null
fi
run sudo usermod -aG video,render,input "$USER_NAME"

# ---------------------------------------------------------------- 3b. audio: mirror speakers on the 3.5 mm jack
log "Audio: speakers on the 3.5 mm jack, volume ${MIRROR_VOLUME}%"
export MIRROR_VOLUME
"$REPO_DIR/scripts/setup-audio.sh"

# ---------------------------------------------------------------- 4. Node.js 22 + pm2
node_ok () {
	command -v node > /dev/null && node -e 'const [a,b,c]=process.versions.node.split(".").map(Number); process.exit(a>=24||(a===22&&(b>22||(b===22&&c>=2)))?0:1)'
}
if node_ok; then
	log "Node $(node -v) already OK"
else
	log "Installing Node.js ${NODE_MAJOR} (NodeSource)"
	if [ "$DRY_RUN" = "1" ]; then echo "[dry-run] curl -fsSL https://deb.nodesource.com/setup_${NODE_MAJOR}.x | sudo -E bash - && sudo apt-get install -y nodejs"
	else
		curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | sudo -E bash -
		sudo apt-get install -y nodejs
		node_ok || die "Installed Node $(node -v) doesn't satisfy MagicMirror's engines (>=22.22.2 <23 || >=24)"
	fi
fi
if [ "$DRY_RUN" != "1" ] && [ "$(pm2 -v 2> /dev/null || true)" = "${PM2_VERSION#v}" ]; then
	log "pm2 ${PM2_VERSION} already installed"
else
	log "Installing pm2 ${PM2_VERSION}"
	run sudo npm install -g "pm2@${PM2_VERSION#v}" --no-audit --no-fund
fi

# ---------------------------------------------------------------- 5. MagicMirror + modules
log "Setting up MagicMirror ${MM_VERSION} and modules"
run "$REPO_DIR/scripts/setup-magicmirror.sh"

log "Installing the overheat guard (checks every 5 min, powers off at 85°C)"
"$REPO_DIR/scripts/install-heat-guard.sh"

# ---------------------------------------------------------------- 6. settings (.env, gitignored)
log "Saving settings to $ENV_FILE"
if [ "$DRY_RUN" = "1" ]; then
	echo "[dry-run] write MIRROR_ROTATION=$MIRROR_ROTATION MIRROR_VOLUME=$MIRROR_VOLUME${FINNHUB_API_KEY:+ and FINNHUB_API_KEY=<hidden>} to $ENV_FILE"
else
	touch "$ENV_FILE"; chmod 600 "$ENV_FILE"
	env_set "$ENV_FILE" MIRROR_ROTATION "$MIRROR_ROTATION"
	env_set "$ENV_FILE" MIRROR_VOLUME "$MIRROR_VOLUME"
	[ -n "$FINNHUB_API_KEY" ] && env_set "$ENV_FILE" FINNHUB_API_KEY "$FINNHUB_API_KEY"
fi

# ---------------------------------------------------------------- 7. display: console autologin -> labwc -> rotation
log "Configuring boot-to-mirror (console autologin -> labwc -> rotation)"
if [ "$DRY_RUN" = "1" ]; then
	echo "[dry-run] getty@tty1 autologin drop-in for $USER_NAME; ~/.profile block to 'exec labwc' on tty1; ~/.config/labwc/autostart -> apply-display.sh"
else
	sudo mkdir -p /etc/systemd/system/getty@tty1.service.d
	# shellcheck disable=SC2016  # $TERM is expanded by systemd/agetty, not here
	printf '[Service]\nExecStart=\nExecStart=-/sbin/agetty --autologin %s --noclear %%I $TERM\n' "$USER_NAME" \
		| sudo tee /etc/systemd/system/getty@tty1.service.d/autologin.conf > /dev/null
	sudo systemctl daemon-reload
	sudo systemctl set-default multi-user.target > /dev/null 2>&1 || true

	PROFILE="$HOME/.profile"; [ -f "$HOME/.bash_profile" ] && PROFILE="$HOME/.bash_profile"
	managed_block "$PROFILE" smart-mirror <<'BLOCK'
# Start the mirror's Wayland session on the physical console (tty1) only, never over SSH.
if [ -z "${WAYLAND_DISPLAY:-}" ] && [ -z "${SSH_CONNECTION:-}" ] && [ "$(tty)" = "/dev/tty1" ]; then
	exec labwc
fi
BLOCK
	managed_block "$HOME/.config/labwc/autostart" smart-mirror <<BLOCK
# Rotate/configure the output (settings in $ENV_FILE).
"$REPO_DIR/scripts/apply-display.sh" >> /tmp/mirror-display.log 2>&1 &
BLOCK
fi

# Kernel command line: stop console blanking; optionally force the HDMI mode.
CMDLINE="$(boot_file cmdline.txt || true)"
if [ -z "$CMDLINE" ]; then
	warn "cmdline.txt not found; skipping consoleblank/HDMI parameters"
elif [ "$DRY_RUN" = "1" ]; then
	echo "[dry-run] cmdline.txt: add consoleblank=0${FORCE_HDMI:+ and (if yes) video=HDMI-A-1:1920x1080@60e}"
else
	[ -f "$CMDLINE.mirror-backup" ] || sudo cp "$CMDLINE" "$CMDLINE.mirror-backup"
	SUDO=sudo cmdline_set "$CMDLINE" "consoleblank=0"
	if [ "$FORCE_HDMI" = "yes" ]; then SUDO=sudo cmdline_set "$CMDLINE" "video=HDMI-A-1:1920x1080@60e"; fi
fi
run sudo loginctl enable-linger "$USER_NAME" # per-user runtime dir exists from early boot, before login

# ---------------------------------------------------------------- 8. pm2: run at boot
log "Registering MagicMirror with pm2 (autostart on boot)"
if [ "$DRY_RUN" = "1" ]; then
	echo "[dry-run] pm2 startOrRestart ecosystem.config.js; sudo pm2 startup systemd -u $USER_NAME; pm2 save; pm2-logrotate"
else
	cd "$REPO_DIR"
	pm2 startOrRestart ecosystem.config.js --update-env
	sudo env "PATH=$PATH:/usr/bin" pm2 startup systemd -u "$USER_NAME" --hp "$HOME" > /dev/null
	pm2 save > /dev/null
	if pm2 install pm2-logrotate > /dev/null 2>&1; then
		pm2 set pm2-logrotate:max_size 5M > /dev/null; pm2 set pm2-logrotate:retain 3 > /dev/null
	else
		warn "pm2-logrotate not installed (non-fatal)"
	fi
fi

# ---------------------------------------------------------------- 9. Wi-Fi: country, power saving, setup hotspot
log "Wi-Fi: regulatory country, power saving off, setup hotspot"
export WIFI_COUNTRY WIFI_HOTSPOT
"$REPO_DIR/scripts/setup-wifi.sh"

# ---------------------------------------------------------------- done
cat <<INSTALL_DONE

$(printf '\033[1;32mInstall complete.\033[0m')
  Rotation: ${MIRROR_ROTATION}   Hostname: ${MIRROR_HOSTNAME}   Volume: ${MIRROR_VOLUME}%   Repo: ${REPO_DIR}
  Reboot to start everything:   sudo reboot
  After boot (about 1 minute) the mirror appears. Phone control: http://${MIRROR_HOSTNAME}.local:8080/remote.html
  Logs: pm2 logs magicmirror      Update later: ~/smart-mirror/update.sh
  Sound: ~/smart-mirror/scripts/test-audio.sh (voice test)   ~/smart-mirror/scripts/set-volume.sh <0-100>
  Wi-Fi: ~/smart-mirror/scripts/wifi-status.sh (signal check). No known network? Join "mirror-setup-NNN" from your phone.
INSTALL_DONE
if [ "$DRY_RUN" != "1" ] && [ "$ASSUME_YES" != "1" ] && [ -t 0 ]; then
	read -r -p "Reboot now? (y/N) " yn
	case "$yn" in [Yy]*) sudo reboot ;; esac
fi
