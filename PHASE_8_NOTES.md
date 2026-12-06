# Phase 8 — Phone page + stock picker

## Built
**`modules/MMM-Control/`**: a phone page at **`http://mirror.local:8080/control`**, served by MagicMirror's own web server (so its LAN-only `ipWhitelist` applies; no new port, no root, no clash with comitup on :80).
- **Stock:** type a ticker → it's checked live (Nasdaq → Yahoo → Finnhub, as MMM-Stock) and only then saved and shown. Up to 6 favorites as one-tap buttons (★ stars the current ticker; tap a favorite, then ★ again, to remove it). Survives restarts. `scripts/set-ticker.sh` still works and clears the phone's override.
- **Teams:** one button per team (opens the detail panel, built in Phase 9), **Premier League / Champions League toggle for Man Utd**, "Close team panel".
- **News:** on/off (the widget is Phase 10; the setting already persists, default off).
- **Screen:** on/off and brightness (via MMM-Remote-Control's own notification interface: `MONITORON/OFF`, `BRIGHTNESS` only), "Show QR".
- **QR code** (bottom-left, white on black, ~240 px): shown for 90 s after the Pi boots (only if MagicMirror starts within 10 min of boot, so `update.sh` restarts don't flash it) and for 2 min on "Show QR". It encodes the Pi's LAN IP (`http://192.168.x.x:8080/control`; works on Androids that can't resolve `.local`) with `mirror.local:8080/control` printed under it. Decoded from the screenshot to check it.
- **Live changes, no restarts:** the node helper broadcasts `CONTROL_SETTINGS` / `CONTROL_ACTION`; MMM-Stock switches ticker immediately (`STOCK_SET`), discarding any in-flight answer for the old ticker.
- **MMM-Stock:** ETFs now work. Nasdaq answers "Symbol not exists" for SPY under `assetclass=stocks`, so it retries `etf` (verified live: SPY/QQQ only under `etf`; BRK.B works as `stocks`; BRK-B is normalised to BRK.B). Company name shown on the phone.
- **Config:** teams moved to a `TEAMS` list at the top of `config.js` (shared by the sports rows, the panel and the phone page), each with its `standings` table(s). `MMM-Control` block holds `panelSeconds`, `qrSeconds`, `bootQrSeconds`, `qrSize`, `qrInvert`; more tunables (rate limits, session length, extra host names, `publicUrl`) are listed in its `node_helper.js` and can be overridden there too.

## Security (new attack surface, kept basic and solid)
| Threat | Defence |
|---|---|
| Internet / other networks | MagicMirror `ipWhitelist` (runs before these routes; verified) |
| Another web site (CSRF) | POSTs need same-host `Origin` + per-session `X-CSRF-Token` header + `application/json` body (≤ 2 KB) |
| DNS rebinding | `Host` must be an IP, `mirror.local`, `<hostname>(.local)` or `localhost` |
| Guests on the LAN | Optional PIN (`CONTROL_PIN` in `.env`, 4–8 digits; `scripts/set-control-pin.sh`). Signed HttpOnly SameSite=Strict cookie, 30 days; changing the PIN logs everyone out. 5 wrong PINs → 15-min lockout per phone |
| Abuse | 60 commands/min per phone; 10 quote checks/min total |
| Injection | Every field validated server-side against a fixed list/pattern; settings file re-sanitised on every load/save; the page sets all text with `textContent`; strict CSP (no inline script), `X-Frame-Options: DENY` |
| Code/config changes | None possible: it writes only `data/settings.json` (600, gitignored) and `data/control-secret` (600). Never `config.js`, code, CSS; never installs anything. Remote-Control actions limited to monitor on/off and brightness |
A misconfigured PIN (not 4–8 digits) disables the page (fail closed) with a message, rather than running without one.

## Tests
`tests/control.test.js` (25): settings sanitising/atomic save/permissions; PIN rules; host/origin/cookie forgery/expiry/PIN-change/CSRF; rate limiter; every command incl. bad input; real Express: CSP, no inline script/innerHTML, full flow, cross-site/no-CSRF/wrong type/oversize/foreign Host refused, PIN lockout, rate limit; LAN-address choice + QR; MMM-Stock ETF fallback on the **real SPY captures** and the in-flight ticker race. Suite: **168 passing**.
Fixtures: `stock/nasdaq_info_SPY_etf_2026-12-06.json`, `stock/nasdaq_info_SPY_as_stocks_error_2026-12-06.json`.
Screenshots: `screenshots/phase8-phone.png` (iPhone 13), `screenshots/phase8-qr.png`.

## Gotchas
- `fetch()` can't set `Host`, so the rebinding test uses raw `http.get`.
- QR white-on-black: modern iPhone/Android cameras read inverted codes; if yours doesn't, set `qrInvert: false` (black on a white square).
- The QR shows the IP at the moment the mirror page loads; after a DHCP change it updates on the next restart/reload.
- Remote-Control's brightness is an overlay (0–100); the page clamps to 10–100 so the mirror can't be "lost" at 0 (use Off for that).
