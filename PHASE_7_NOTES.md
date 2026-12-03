# Phase 7 — Basic security review

Scope: a normal home setup, no hardening for its own sake. Checked every way someone could reach the mirror.

## Found and fixed
1. **HIGH — unauthenticated code execution through the phone-remote web page.** MMM-Remote-Control's `secureEndpoints` only protects `/api/*`. Its web-UI routes (`/remote?action=…`, `POST /post?data=config`) had **no key check** and accept SAVE/config post (rewrites `config.js`, which Node runs), INSTALL (`git clone` + `npm install` of any repo), UPDATE, SHUTDOWN, REBOOT and COMMAND. Anyone on the LAN (a guest, a compromised smart-bulb) or the setup hotspot could run code on the Pi, and `admin` has passwordless sudo. Confirmed with a harmless probe (`INSTALL&url=notaurl` ran `git clone notaurl`).
   **Fix:** new `MMM-RemoteGuard` (listed before Remote-Control) allows only an explicit list: show/hide/toggle modules, monitor on/off/status, brightness, refresh, restart, alerts. Everything else on `/remote` and all of `/post` returns 403. Verified live; the phone page, show/hide, and monitor control still work. Tested on a real Express app (this caught a bug in my first version: Express strips the mount path from `req.path`).
2. **MEDIUM — SSH password = root.** Default Pi OS user is passwordless-sudo. Added optional `scripts/harden-ssh.sh` (key-only, no root login; refuses to run unless a public key is already installed; validates with `sshd -t`) and README steps for a Windows PC.
3. **LOW — no automatic security updates.** `install.sh` now installs and enables `unattended-upgrades` (daily Debian security patches, no forced reboot).

## Checked and fine (no change)
- **MagicMirror port 8080:** LAN-only whitelist (loopback, 192.168/16, 10/8, 172.16/12; verified earlier that it truly rejects other addresses). It listens on `0.0.0.0` only so phones can reach it; nothing is exposed beyond your router unless you port-forward (README says don't).
- **REST API `/api/*`:** `secureEndpoints: true` returns 403 for shutdown/reboot/config/install with no API key.
- **Wi-Fi setup hotspot:** WPA2 password, only exists with no Ethernet and no Wi-Fi (Phase 6). The hotspot's 10.41.0.0/24 is inside the `10.0.0.0/8` whitelist, which is acceptable behind that password (and the guard above now limits what a connected phone can do).
- **Secrets:** `.env` is 600 and gitignored; `/etc/comitup.conf` is 600; no secret in `config.js`; the repo ignores images/backups. The hotspot password is in a world-readable `/run` file by design (it is shown on the mirror's screen anyway).
- **Supply chain:** MagicMirror, Remote-Control, pm2 and the fantasy model are pinned to exact versions/commits; the Pi OS image and apt packages come from official repos. Custom modules only make outbound requests (no listening ports).
- **Root scripts:** the Wi-Fi guard and comitup hook run from root-owned copies in `/usr/local`, not from your home folder.
- **Other listening ports:** only SSH (22), MagicMirror (8080) and mDNS (5353) on a stock Lite install plus these modules. No firewall added: on a home LAN behind NAT it would add lockout risk without closing anything that's open.

## Not done on purpose (overkill for a home mirror)
Firewall rules, fail2ban, TLS/basic-auth on port 8080, SSH on a non-standard port, hotspot timeouts. Say so if you want any.

## Your part
Don't port-forward 8080 or 22; use a long unique SSH password (or the key steps); keep your Wi-Fi/router password strong and the router firmware updated; don't put the mirror on a guest network that untrusted devices share.
