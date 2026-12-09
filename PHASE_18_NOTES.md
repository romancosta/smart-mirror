# Phase 18 — random cartwheel

**Ask:** another animation of the same stick figure, appearing randomly: max 5 a day, never more than once in any hour, and he cartwheels across the screen.

## Cartwheel (`MMM-Egg/pose.js`)
- The same character (plain round head, bean body, stick limbs, mitten hands), face-on.
- A star pose: arms up in a V (40° each side), legs apart in a V (38°).
- The whole pose rotates clockwise about the mid-torso while it travels left to right at 460 px/s: off-screen left to off-screen right in about 3.3 s.
- Rolling without slipping: x advances by the mean hand/foot radius per radian, so he does about 1.5 turns across a 1080 px screen.
- Each frame is lowered so the lowest part (hand, foot or head) just touches the ground. That gives a natural bob. Tests check that it never floats or sinks, at 50 fps over the whole roll.
- It uses the same renderer and the same `lockString` news hiding as the opinion. Primitive ids are `cw-*`, so the SVG elements never clash with the walker's.

## Random schedule (`MMM-Egg/lib/schedule.js` + `node_helper.js`)
- The decision is made on the server, not in the browser. A browser reload or a second display can't trigger extras or reset the limits.
- A check runs every 30 s and plays only if all of these hold:
  - today's count is below `maxPerDay` (5), with the day rolling over at local midnight (ET);
  - at least `minGapMinutes` (60) have passed since the last one. Two plays an hour or more apart can't share a clock hour, so "never more than 1 in any hour" holds exactly;
  - it's inside the daily window (08:00–22:00);
  - the planned time has arrived.
- After each play the next time is planned as the gap plus a random 1–300 min. That gives about 4 a day inside the window: over 1000 simulated days, mostly 3-5 and now and then 2, never more than 5.
  - My first setting was 1–150 min, which hit the cap of 5 on almost every day. A test caught that, so I widened it.
  - A plan that went stale (e.g. it fell overnight) is re-rolled from "now", so the window opening isn't a fixed moment like 08:00 sharp.
- Counts only when the screen confirms: the helper sends `EGG_PLAY {id}`, and the front end answers `EGG_STARTED {id}` only if it actually started.
  - If an act is already running, or a team / fantasy panel is up (tracked from the `*_DETAIL_OPEN/CLOSE` notifications, with a 130 s expiry in case a close is missed), nothing is counted and it tries again 30 s later.
- State `{day, count, last, next}` is in `data/egg-schedule.json`: gitignored, mode 600, written atomically, validated on load. A restart can't reset the limits, and a corrupt or tampered file falls back to a blank state.
- The phone egg doesn't affect the schedule.
- Everything is in config.js: `random.{enabled, animations, maxPerDay, minGapMinutes, extraMinutesMax, window, timeZone}` (defaults 5, 60, 300) and `cartwheelSpeed`.
- Choice: I added the 08:00–22:00 window so he doesn't cartwheel across a dark room at 3 AM. Widen it, or set `window: null`, to allow any time.

## Verified
- `npm test` passes: 248 tests. These include a 60-day minute-by-minute simulation checking that:
  - there are never more than 5 plays a day;
  - there are never two plays in the same clock hour, and plays are always at least 60 min apart;
  - plays happen only in the window, the daily count varies, and a greedy config is still capped at 5.
  - The rest cover the day and window rollover, restart persistence, tampered files, and the cartwheel's geometry.
- Dev server, in the page: `play("cartwheel")` rolled across, news hid and came back, and the layer went away afterwards (`screenshots/phase18-cartwheel.png`, `phase18-cartwheel-preview.mp4`).
- End-to-end with a temporarily shortened schedule (gap 0, 1 min): the helper fired on its own, the screen showed him at about 85 s, the count was recorded only after the confirmation, and the state file was saved (`{"count":2,…}` after two). The config was then restored.
