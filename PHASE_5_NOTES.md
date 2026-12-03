# Phase 5 — Fantasy basketball + layout reshuffle

## Built
**`modules/MMM-Fantasy/`** — this week's matchup: both teams' scores so far and projected week finals, e.g. `Hollywood Beach Ballers 934 proj 1,586 / Michael's Magnificent Team 734 proj 1,425 / 86% win probability`.
- Runs on the Pi. No routines, no cloud sessions. Reads ESPN's public fantasy API.
- **Uses your fantasy-basketball-gm model unchanged** (`week_projection`: per-player rates shrunk toward last year / preseason projection, injury odds, back-to-back rest, best legal lineup per day). A thin Python wrapper (`python/matchup_json.py`) imports the model and prints JSON; the Node side runs it, caches the result and renders it.
- Verified live: wrapper output equals `python3 -m fbgm matchup` (me 1,469 vs opp 1,530, margin −61).
- The model is cloned by `scripts/setup-magicmirror.sh` into `~/fantasy-basketball-gm`, **pinned to commit `a6d301b`** (`FBGM_COMMIT` in `versions.env`). Upstream edits can't change the mirror until you bump the pin.
- League id, team id (31 = Hollywood Beach Ballers), season (`auto`: Oct–Dec → next year's label, so 2026-27 = 2027), python binary, poll windows and intervals are all in `config.js`. Nothing is hard-coded in the module. The wrapper overrides the model's own league constants from that config.
- **Schedule** (ET): every 10 min inside windows: weekdays 7 PM–1 AM, weekends noon–1 AM. An overnight window belongs to the day it starts (Fri night runs to Sat 1 AM; Sun night to Mon 1 AM). A 15-minute tail after each window catches the final scores. Outside windows: last result stays up and refreshes every 2 h (picks up Monday's new matchup). After a failure it retries after 5 min.
- Fail soft: the last good score always stays on screen; `◌ stale` after 3 missed intervals (or failing inside a window); first-ever failure shows "Fantasy score unavailable — retrying", never blank. Disk cache survives reboots. Never two model runs at once.
- **Win probability replaces the projected margin** (`winProb: true`, the default). It's the model's own 4000-run week simulation, the same figure as your nightly report's "win chance" (verified: 85.6% both ways); it adds ~0.2 s per poll. Shown as `86% win probability`, and never as 100% or 0% (`>99%`, `<1%`). Only if the simulation is unavailable does the block fall back to the projected margin; `winProb: false` forces the margin.
- First poll after install can take minutes (game logs download once and are cached); later polls ~10 s. The runner timeout is 6 minutes, and a timed-out run still keeps what it downloaded, so the retry finishes faster.

## Layout (your request)
- **Top-left:** clock, then UNH quote directly under it.
- **Top-right:** weather (current + 5-day), then **high tides directly under the forecast**.
- **Bottom band:** sports, with the **fantasy matchup directly under it**.
Stock and tides gained an `align` option (left/right) so each hugs the right edge of its column.
Screenshot: `screenshots/phase5.png`. The top-right stack now ends at ~31% of the screen height, slightly into the area I'd planned to leave clear. If it intrudes on your reflection, say so and I'll drop the "next high" and "low" lines or shrink the forecast.

## Tests
`tests/fantasy.test.js` (20): window edges incl. overnight/Friday→Saturday/Sunday→Monday, tail, DST (EDT), bad times, season label; runner (args, `~`, errors, crash, garbage, timeout, missing binary); store/view on the real capture; cadence in/out of windows; fail-soft/stale; disk cache; Python wrapper against a stand-in `fbgm` (shape, config overrides, errors, offline replay); layout order and config checks. Suite: **102 passing**.

## Gotchas / open items
- **League visibility:** ESPN answered without login from this build environment, but that environment's network may inject credentials, so I can't prove the league is public from here. On the Pi: `curl -s -o /dev/null -w '%{http_code}\n' https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/2027/segments/0/leagues/153490?view=mTeam` should print `200` (a private league prints 401). If it's private, add `ESPN_S2` / `SWID` to `.env` (the module passes them through).
- Each poll takes ~15–30 s here (about 10–20 ESPN calls; historical game logs are cached on disk after the first run, so the **first poll after install is the slowest**, up to a minute or two). The module shows "Loading…" until it finishes.
- The model only supports ESPN points leagues with the scoring in its `SCORING_CONFIRMED` table (yours). It prints a warning to stderr if the league's scoring ever differs.
- If you change the model repo, bump `FBGM_COMMIT`; the wrapper depends on `fbgm.model.League`, `week_projection`, `opponent_id`, `win_probability`, `team_names`, `matchup_period`, `week_days`, `today`.
- Pi needs `python3` (Pi OS Lite has it; `install.sh` also lists it explicitly).
