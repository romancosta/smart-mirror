# Phase 4 — Deployment

## Built
- `install.sh` — fresh-Pi installer (interactive, `--yes`, or `--dry-run`). Idempotent. Steps, in dependency order: preflight → questions (hostname, rotation, force-HDMI, optional Finnhub key) → hostname → apt packages → Node 22 (NodeSource) → pm2 (pinned) → MagicMirror + modules → `.env` → console autologin + labwc + rotation → `cmdline.txt` → pm2 autostart (systemd) + log rotation.
- `update.sh` — `git pull --ff-only`, refresh MagicMirror/modules, validate config with MagicMirror's own checker, restart. Local edits are auto-stashed and re-applied; a failing config check rolls back and leaves the running mirror untouched.
- `scripts/start-mirror.sh` (what pm2 runs: waits for the Wayland session, then execs Electron), `scripts/apply-display.sh` (wlr-randr rotation, usable over SSH), `ecosystem.config.js` (pm2 app, exponential restart backoff).
- Helpers: `set-ticker.sh`, `set-location.sh` (ZIP → coordinates + nearest NOAA stations), `find-team.sh` (ESPN search → paste-ready config line).
- `README.md` — Imager settings, first boot, install, daily use, changing things, troubleshooting.
- `tests/deploy.test.js` (+1 whitelist test in `config.test.js`) — suite is now **82 passing**; shellcheck clean at warning level.

## How boot works
`power → systemd getty@tty1 autologin (admin) → ~/.profile: exec labwc (tty1 only, never over SSH) → labwc autostart: apply-display.sh (rotate)`
in parallel: `systemd pm2-admin → pm2 → start-mirror.sh (waits for /run/user/<uid>/wayland-*) → Electron (MagicMirror)`.
`loginctl enable-linger` makes `/run/user/<uid>` exist from early boot so the two don't race. If the compositor takes longer than 10 min, the wrapper exits and pm2 restarts it with backoff.

## Bug found and fixed in Phase 1 config
MagicMirror's sample whitelist style (`"::ffff:192.168.3.0/28"`) **never matches**: MM normalises v4-mapped clients to plain IPv4 before comparing. My Phase 1 `ipWhitelist` used that style and would have blocked your phone (and `remote.html`). Verified live from a non-loopback address (403 before, 200 after) and now covered by a test that applies MM's own matching rules to `config.js`. Plain IPv4 CIDRs are used (`192.168.0.0/16`, `10.0.0.0/8`, `172.16.0.0/12`).

## What was verified here vs. what needs the Pi
Verified in this environment:
- All installer logic via dry-run; shell helpers (managed blocks, `cmdline.txt` single-line editing, `.env`) against temp files; `apply-display.sh` / `start-mirror.sh` against stubbed `wlr-randr`/`electron`; `update.sh` against a real throwaway git origin (clean update, kept local edits, conflict, rollback).
- Every apt package name exists in Debian **trixie arm64** (checked against the live package index): labwc 0.8.3, wlr-randr 0.4.1, wlopm 0.1.0, libgtk-3-0t64, libasound2t64, libatk-bridge2.0-0t64, libcups2t64, etc.
- labwc: read its man pages (from the 0.8.3 package): `autostart` runs after the compositor starts with `WAYLAND_DISPLAY` set; there is no idle blanking unless you install swayidle (we don't).
- Remote-Control: monitor on/off uses `wlopm` on Wayland (installed); under pm2 its Restart exits cleanly and lets pm2 restart.

**Not verifiable without the hardware — expect to check these on first boot:**
1. HDMI0 → LVDS board actually syncs (the `video=HDMI-A-1:1920x1080@60e` force is the standard fix, and is reversible: see README).
2. Rotation direction (90 vs 270; one command to flip).
3. Electron on Pi 4 Wayland (GPU flags, sandbox): README has the `ELECTRON_EXTRA_FLAGS` escape hatches.
4. Whether the LVDS board honours DPMS for Remote-Control's monitor on/off.
5. The wlr-randr output name is assumed `HDMI-A-1` (falls back to the first output listed).

## Decisions
- Lite + labwc + pm2 (your choice) instead of a desktop image; no swayidle/screensaver so the display never blanks.
- Cursor: no pointer device attached means labwc draws none, and the page sets `cursor: none` as a belt-and-braces. labwc has no cursor-hide option.
- Settings that vary per install (rotation, optional key, Electron flags) go in the gitignored `.env`, so `git pull` never touches them.
- `install.sh` runs from the cloned repo (no curl|bash), so you can read it before running and `--dry-run` it.

## Gotchas / open items
- The README clone command uses branch `ccr-45e196d3-4g3bnt` because nothing is merged to `main` yet. Drop `--branch …` after merging.
- Yahoo/Finnhub parsers remain unverified live (see Phase 3).
- helper scripts edit `config/config.js` with anchored regexes; they're tested against the shipped file. If you restructure `config.js` heavily, edit by hand.
- `find-team.sh` works for any ESPN team, but only NBA, NFL, college football and soccer have been exercised in tests. Other leagues (MLB, NHL…) use the same code path with ESPN's season types, untested.

## Future phases (unchanged)
Audio through the mirror's speakers · "Steven" voice assistant / mic · presence-based wake · screen on/off schedule (smart plug for now).
