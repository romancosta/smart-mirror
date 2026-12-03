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
- **comitup is installed but not started during the install** (a temporary `policy-rc.d` guard). Its start would re-home `wlan0` and kill an SSH session running over Wi-Fi mid-install. After install only the guard (see above) can start it.
- **Wi-Fi step is last in `install.sh`**, so anything that disturbs the network can't interrupt the rest.
- **Banner is `top_bar`**, not the middle: it pushes content down only while shown, and the reflection zone stays clear.

## Bug caught while checking the banner
`this.show(0, {…})` throws in MagicMirror (signature is `show(speed, callback, options)`). Found in the screenshot run, fixed, and covered by a regression test.

## Verified here vs. needs the Pi
Verified: file output (cmdline stays one line, idempotent, password preserved, country override/validation, `--no-hotspot`, dry-run writes nothing), the state hook against a fake root (SSID expansion exactly as comitup does it: `<nnn>` = first 3 digits of its persisted id; escaping; no password outside HOTSPOT), banner logic, the status script against a stubbed `iw`, config/README wiring. Suite: **129 passing**; shellcheck clean.

**Cannot be verified without the hardware**: comitup actually starting on Pi OS Trixie, the captive-portal popup on your phone, `wifi.powersave=2` taking effect on the Pi's brcmfmac chip (check `iw dev wlan0 get power_save`), and the regulatory country (check `iw reg get`).

## Hotspot gating (added after your security question)
comitup on its own is **not** safe by default for this mirror: it ignores Ethernet and raises its hotspot at every boot, and with no saved Wi-Fi it stays up indefinitely, even with a cable plugged in. So it is **not enabled at boot** any more. A root-owned guard service (`mirror-wifi-guard`, installed to `/usr/local/sbin`, polls every 5 s) is the only thing that starts it:
- **Ethernet connected → hotspot never up.** The guard stops comitup, takes the hotspot connection down (comitup's own shutdown deliberately leaves it running), clears comitup's firewall chains and removes the on-screen banner.
- **Wi-Fi connected as a client → nothing to do** (our own hotspot connection is not counted as "connected").
- **Neither, for 60 s → start comitup.** The 60 s grace also means the hotspot no longer flashes up at boot.
- Safety invariant tested exhaustively: with Ethernet connected, the decision can never be `start`, for every combination of the other inputs.
- A cable plugged into a dead switch (NetworkManager state not `connected`) doesn't count as Ethernet.
- Ethernet-only + no Wi-Fi configured: no hotspot at all. Join Wi-Fi then with the README's `nmcli` commands over SSH.
- `update.sh` refreshes the installed guard when the repo version changes.
- Logs: `journalctl -u mirror-wifi-guard -f` (one line per change: `ethernet=0 wifi-client=0 comitup=0 hotspot=0 no-network-for=61s -> start`).

## Behaviour to know about
- With no Ethernet and no Wi-Fi, the (password-protected) hotspot stays up until a network is joined; comitup retries saved networks every few minutes while nobody is connected to it. There is no time limit on it. Say if you want one.
- Phones on the hotspot get 10.41.0.x, which the mirror's `10.0.0.0/8` LAN whitelist admits; the WPA2 password is what keeps strangers out.
- comitup is not pinned (Debian's version); it comes from apt.
- To add this to an existing install: `git pull` (or `update.sh`), then `~/smart-mirror/scripts/setup-wifi.sh`, then reboot.
