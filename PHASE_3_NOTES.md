# Phase 3 — Stock + tides

## Built
**`modules/MMM-Tides/`** (NOAA CO-OPS, station **8722979 Hollywood Beach**)
- Requests exactly: `product=predictions, interval=hilo, datum=MLLW, time_zone=lst_ldt, units=english` + `begin_date` (today in ET) + `range=48`.
- Shows today's highs prominently with heights, lows dimmed, station name. Highs already past dim out. Once the day's last high passes it adds `next high Tomorrow 2:28 AM`.
- Predictions never change, so it fetches once at startup, then again when the cache no longer covers today (right after midnight) or every 6 h. After a failed fetch it waits 10 min before retrying.
- Config: `station, stationName, datum, units, timeZone, showLows, showHeights, updateInterval, retryInterval, staleAfter`.

**`modules/MMM-Stock/`** (UNH)
- Sources tried in order: **Nasdaq** (no key) → **Yahoo** chart (no key, two hosts) → **Finnhub** (only if `FINNHUB_API_KEY` is set). Config: `sources`.
- Shows price, $ change, % change and market status (PRE-MARKET / MARKET OPEN / AFTER-HOURS / MARKET CLOSED). Nasdaq reports status itself; for the others a local NYSE calendar supplies it (holidays, observed-day rules, 1 PM early closes, DST).
- Refresh by market state: open 60 s, pre/after 2 min, closed 15 min (`intervals`).
- Stale = no success for 3× the current interval (min 5 min). A stale quote's market status comes from the local calendar, so it never says "open" at midnight.
- Greyscale: up = bright, down = grey, arrows ▲/▼. No red/green.
- `.env` reader (`lib/env.js`, no dependency) loads `<repo>/.env`; real environment variables override it.

## Tests
`tests/tides.test.js` (15), `tests/stock.test.js` (22). Whole suite: **62 passing** (`npm test`).
Real captures: Nasdaq quote (pre-market), Nasdaq market-info, Nasdaq unknown-symbol error, NOAA 48 h predictions, NOAA error body.
Test highlights: fallback chain incl. Finnhub key only as header and only if set; DST/EDT; weekends/holidays/half days; local calendar cross-checked against Nasdaq's own open/close times; tide rollover at midnight; fail-soft + disk cache for both modules.

## Layout deviation from the Phase 0 mockup
MagicMirror's `bottom_bar` is always the lowest region, so tides (`bottom_left`) and the UNH quote (`bottom_right`) sit **directly above** the sports block, not below it. Same bottom band, same clear middle.

## Free key (optional) — you don't need one
Nasdaq + Yahoo need none. If both are ever blocked, Finnhub is the third fallback:
1. Sign up at https://finnhub.io/register (free).
2. Copy the API key from the dashboard.
3. On the Pi: `echo "FINNHUB_API_KEY=your_key_here" >> ~/smart-mirror/.env && pm2 restart magicmirror`.
(Phase 4's install.sh will offer to do this interactively.)

## Gotchas / open items
- **Yahoo and Finnhub parsers were not verified live.** Yahoo returned HTTP 429 to this build environment (datacenter IP) and I have no Finnhub key. Their fixtures are labelled `*_SYNTHETIC.json` and follow the documented response shapes. Nasdaq (the primary) is verified against real responses. Worth a look on the Pi: `journalctl`/`pm2 logs` will show `[MMM-Stock]` warnings if Nasdaq fails and which fallback served the quote.
- Nasdaq's pre-market/after-hours `primaryData` is the extended-hours price; its "change" is relative to Nasdaq's own reference (we saw +2.01 pre-market vs a closing price 1.17 lower). We display what Nasdaq reports.
- Nasdaq's API is unofficial; it needs a browser-like User-Agent (sent). If it changes, Yahoo takes over automatically.
- Tide times assume the NOAA station and `timeZone` share a zone (true for Florida). A station in another zone would need `timeZone` set to that zone.
- Market holidays are computed by rule for any year; NYSE special closures (e.g. national days of mourning) aren't predictable, and the Nasdaq status handles those when the primary source is up.
