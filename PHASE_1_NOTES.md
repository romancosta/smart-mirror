# Phase 1 — Scaffold + base config

## Built
- `versions.env` — pins **MagicMirror v2.38.0**, **MMM-Remote-Control v6.2.0**, Node 22.
- `scripts/setup-magicmirror.sh [MM_DIR]` — idempotent: clone/checkout pinned MM tag, `npm install`, **symlink** `config/config.js` + `config/custom.css` + every `modules/MMM-*` into MM, clone/pin Remote-Control. Shared by install/update (Phase 4) and dev. `SKIP_ELECTRON=1` for server-only installs.
- `config/config.js` — clock (12 h, ET), weather current + 5-day (NWS `weathergov`, no key), Remote-Control (no screen UI). Location tunables in the `SITE` block at the top.
- `config/custom.css` — mirror theme: pure black, white/grey only, middle regions force-hidden.
- `scripts/dev/run-server.sh`, `scripts/dev/screenshot.js` — headless server + 1080×1920 Chromium screenshot.
- `tests/config.test.js` (`npm test`, 5 passing) — 12 h/imperial, whitelist not open, no module in the reflection zone, NWS at 33019 coords, clock TZ, Remote-Control secured/QR off.
- `screenshots/phase1.png`.

## Decisions
- MM lives at `~/MagicMirror` on the Pi, *outside* the repo; the repo is linked in. Config edits = `git pull` + `pm2 restart`, and MM upgrades never touch your config.
- Server listens on `0.0.0.0:8080`, whitelist = loopback + RFC1918 LAN ranges only. Phone remote: `http://mirror.local:8080/remote.html`.
- Remote-Control's on-screen QR code disabled (it would show through the glass).
- MM v2.38 runs Electron with `--ozone-platform=wayland` by default (`npm start`) — matches the Lite + labwc plan.

## Gotchas
- **Upstream bug:** v2.38 `weathergov` treats NWS observation wind speed (km/h) as m/s, so wind reads ~3.6× too high (showed 37 mph vs ~8 actual). The wind row on current weather is hidden via CSS (`.wx-current`); remove the rule when fixed upstream.
- The built-in weather module has no "stale" badge; on a failed fetch it keeps showing the last data (retry with backoff). Custom modules (Phases 2–3) will show an explicit stale marker.
- Dev environment only: Node's fetch needs `NODE_USE_ENV_PROXY=1` behind this sandbox's proxy (set in `run-server.sh`). Irrelevant on the Pi.

## Open items
- Rotation (90° default) is applied in Phase 4 at the compositor; screenshots are already rendered at portrait 1080×1920.
