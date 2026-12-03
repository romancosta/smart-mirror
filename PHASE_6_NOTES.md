# Phase 6 — Wi-Fi as a first-class connection

## Built
- **`scripts/setup-wifi.sh`** (called as the last step of `install.sh`; also runnable alone, idempotent, `--dry-run`, `--no-hotspot`):
  1. **Country US** (`WIFI_COUNTRY` to override): `cfg80211.ieee80211_regdom=US` on the kernel command line (single line, backed up), `/etc/modprobe.d/mirror-cfg80211.conf`, plus `iw reg set`, `raspi-config nonint do_wifi_country` (if present), `rfkill unblock wifi`, `nmcli radio wifi on` for right now.
  2. **Power saving off**: `/etc/NetworkManager/conf.d/99-mirror-wifi.conf` (`[connection] wifi.powersave = 2`, the default for every Wi-Fi profile, including the hotspot), `nmcli connection modify … 802-11-wireless.powersave 2` on already-saved networks, and `iw dev <if> set power_save off` immediately.
  3. **Setup hotspot: comitup 1.43** (from Debian Trixie, which runs on NetworkManager; verified in the package index). SSID `mirror-setup-NNN`, **random 12-hex WPA2 password** (kept across re-runs, `/etc/comitup.conf`, mode 600). Captive portal at **http://10.41.0.1**.
- **`MMM-WifiSetup`**: a banner on the mirror itself that appears **only while the hotspot is up**: "WI-FI SETUP — join *mirror-setup-482* / Password: … / open 10.41.0.1". Fed by `scripts/comitup-callback` (comitup's state hook → `/run/smart-mirror/wifi.json`). Invisible otherwise. Screenshot-checked in both states.
- **`scripts/wifi-status.sh`**: country, power saving, SSID, signal (dBm) with a plain-English rating, speed, band, address, hotspot state; `-w` refreshes every 2 s.
- **README "6. Moving / changing Wi-Fi"**: hotspot walkthrough, copy-paste `nmcli` blocks (scan with signal, join with hidden prompts, hidden SSIDs, priority, forget), signal check and thresholds, band forcing, power-save/country verification, disconnect log search.

## Decisions (and why)
- **comitup over a hand-rolled hotspot**: maintained, in Debian, captive portal included, no custom web code to secure.
- **Hotspot password on, shown on the mirror.** comitup's hotspot is open by default. Phones on it get 10.41.0.x, which is inside the `10.0.0.0/8` LAN whitelist, so an open hotspot would let a neighbour reach the remote-control page. A password closes that, and the screen banner removes the "what's the password?" problem.
- **comitup is installed but not started during the install** (a temporary `policy-rc.d` guard). Its start would re-home `wlan0` and kill an SSH session running over Wi-Fi mid-install. It starts on the next reboot.
- **Wi-Fi step is last in `install.sh`**, so anything that disturbs the network can't interrupt the rest.
- **Banner is `top_bar`**, not the middle: it pushes content down only while shown, and the reflection zone stays clear.

## Bug caught while checking the banner
`this.show(0, {…})` throws in MagicMirror (signature is `show(speed, callback, options)`). Found in the screenshot run, fixed, and covered by a regression test.

## Verified here vs. needs the Pi
Verified: file output (cmdline stays one line, idempotent, password preserved, country override/validation, `--no-hotspot`, dry-run writes nothing), the state hook against a fake root (SSID expansion exactly as comitup does it: `<nnn>` = first 3 digits of its persisted id; escaping; no password outside HOTSPOT), banner logic, the status script against a stubbed `iw`, config/README wiring. Suite: **121 passing**; shellcheck clean.

**Cannot be verified without the hardware**: comitup actually starting on Pi OS Trixie, the captive-portal popup on your phone, `wifi.powersave=2` taking effect on the Pi's brcmfmac chip (check `iw dev wlan0 get power_save`), and the regulatory country (check `iw reg get`).

## Behaviour to know about
- comitup looks only at Wi-Fi. **With Ethernet and no saved Wi-Fi, the (password-protected) hotspot is still broadcast.** Stop it with `sudo systemctl disable --now comitup`, or answer `no` at install.
- The hotspot flashes up for a few seconds at every boot before it joins a known network (comitup's startup sequence).
- If a saved network is out of range, comitup tries to join it for up to ~3 minutes, then brings up the hotspot, then retries periodically while nobody is connected to the hotspot.
- comitup is not pinned (Debian's version); it comes from apt.
- To add this to an existing install: `git pull` (or `update.sh`), then `~/smart-mirror/scripts/setup-wifi.sh`, then reboot.
