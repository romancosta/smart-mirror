# Phase 15 — sound cues

**Goal:** short, subtle sounds on the mirror speakers when something happens in fantasy or in a followed team's live game.

## What plays
- **Fantasy:** a swoosh up when we take the lead and a swoosh down when we lose it. Only a change between two successful runs of the model in the same week counts. Polling is every 5 min inside the windows (was 10).
- **Heat ("key-moments" profile, as asked):**
  - tip-off;
  - end of each quarter, including a break missed between polls (the period number moved on);
  - 2:00 left in the 4th, once;
  - lead changes only when the period is ≥4 and ≤2:00 remains (OT included).
  - Ordinary baskets play nothing.
- **Man Utd / Dolphins / Canes ("scores" profile):**
  - our goal is a bright two-note rise; a football score is a soft horn;
  - any opponent score is a low thud.
- **Any team:** a win gives a three-note chime. A loss is mapped to `null` (silent) in config.js; a draw gives nothing.
- Live polling is every 60 s (was 2 min), so a sound comes at most about a minute after the event.

## Design
- `modules/MMM-Sounds` has no screen position. All MagicMirror helpers share one Node process, so the publishers talk to it over an in-process EventEmitter (`lib/bus.js`, a `Symbol.for` global singleton). There are no sockets and no new network surface.
  - TeamSchedule `store.soundFeed(now)`: teams refreshed successfully *this* poll (stale data never triggers), games that are live, start within 2 h, or ended within 8 h.
  - Fantasy helper: emits on each new `lastSuccess`; the cached result from before a restart is skipped.
- `lib/detect.js` is pure: (memo, snapshot) → events.
  - The first sighting of a game or a fantasy week is a baseline, so restarts and reloads mid-game are silent.
  - One sound per game per poll, chosen by priority: final > lead change > score > crunch > period end > tipoff.
- `lib/player.js`:
  - `aplay -q <file>` (ALSA default = Headphones);
  - ≥4 s gap, queue of 3 (extras dropped), 15 s kill;
  - quiet hours 23:00–09:00 ET, overnight-aware;
  - a missing aplay is logged once.
- ESPN team schedule: `normalizeEvent` now carries `period` and `clock` (seconds; from `status.clock` or `displayClock`).

## Phone page
- Sounds section with an on/off switch, saved in `data/settings.json` as `sounds.enabled` (sanitized boolean, default on).
- A Test list + button. The server only accepts events in the fixed list. Test plays ignore quiet hours and the switch, but still go through the queue and gap. The quiet-hours line comes from config.
- Security unchanged: same auth/CSRF/Origin/rate limits; the command takes `{enabled:boolean}` or `{test:<known event>}` only; the page renders text with textContent.

## Sounds
- Original WAVs (mono, 16-bit, 44.1 kHz, peaks -6 to -15 dBFS) are synthesized by `scripts/dev/make-sounds.sh` with ffmpeg `aevalsrc`. The output is bit-exact and reproducible, has no licences, and is committed (≈620 KB).
- Overrides go in `sounds/custom/<event>.wav`, which is gitignored.

## Verified
- `npm test` passes: 227 tests. New `tests/sounds.test.js` covers:
  - detection: baselines, the Heat sequence, missed breaks, the lead-change window, finals, scores, fantasy weeks, priority;
  - the player: quiet hours, overrides, path safety, queue and gap, missing aplay;
  - the feed filter, the controller command and validation, settings sanitize, and config.
- Dev server: the MMM-Sounds helper loads; the phone page tests, toggles and shows quiet hours (`screenshots/phase15-phone-sounds.png`). The sandbox has no aplay, so the helper logged the one-time warning.
- A stubbed end-to-end run (bus → detect → player) gave tipoff, then lead-them (with period-end and crunch folded in), then "off" while switched off, then the fantasy swoosh.
- **Not yet verified live:** ESPN's in-game `period`/`clock` (no NBA game was on during the checks); it's parsed from the documented fields, with a displayClock fallback. Check it in the Pi's log during the next Heat game: `pm2 logs magicmirror --lines 200 | grep MMM-Sounds`.
