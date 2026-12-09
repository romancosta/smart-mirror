# Phase 16 — phone volume slider, Pi temperature gauge

## Volume slider (phone page → Sounds)
- `MMM-Control/lib/volume.js` runs `amixer -c Headphones -M sget|sset PCM N% unmute`:
  - `execFile` with an argv array: no shell, no sudo (the mirror user is in the `audio` group);
  - the card and control names come from config.js (`audioCard`, `audioControl`) and must match `[A-Za-z0-9_-]{1,32}`;
  - the level must be an integer 0–100, checked in the controller and again in the lib;
  - 5 s timeout.
- Saved as `sounds.volume` in `data/settings.json` (sanitized; `null` = leave the system level alone).
  - There's no `sudo alsactl store` from the web process. Instead, the helper re-applies the saved level at every MagicMirror start, so a power cut can only bring back the old level until MM starts.
  - `scripts/set-volume.sh` clears the saved phone level, so whatever you set by script sticks.
- At start the helper reads the current level for the slider. If amixer fails (no card), the slider is hidden and a warning is logged.
- Each change plays the `tipoff` ding as a preview (not at 0%). It goes through the normal command auth, CSRF, Origin check and rate limit.

## Pi temperature gauge (MMM-PiTemp, top_left, right after MMM-Stock)
- A car-style engine temperature gauge, revised from a plain text line at the user's request:
  - a 120° arc from C (40 °C) to H (85 °C = heat-guard power-off), with 5 ticks;
  - a bright, thicker band from `warnC` 75 °C (the Pi 4 throttles at 80);
  - a white needle that eases to each reading (1.5 s CSS transition);
  - the reading below (`Pi 144°F`), bright inside the danger zone.
- Drawn as SVG strokes in greyscale, with no filled shapes, built once in getDom. Updates only rotate the needle and change the text in place.
- The geometry is in `gauge.js`: pure functions loaded with getScripts in the browser, and tested in Node.
- The helper reads `/sys/class/thermal/thermal_zone0/temp` every 15 s: one ~6-byte sysfs read and one tiny socket message. That's negligible on a Pi 4, so 15 s was kept as asked.
- Fail soft: the last good value stays with "◌ stale". With no reading ever, the needle is parked at C, greyed, with `Pi --°F`.

## Verified
- `npm test` passes: 233 tests.
  - Volume: argv, validation, re-apply at start, preview, hidden without a card.
  - Settings sanitize; temp parse, fail-soft and stale; config placement.
- Dev server, with a fake `amixer` on PATH and a fake temp file:
  - the slider showed 55%; moving it to 35% ran `-M -q sset PCM 35% unmute` and saved it (`screenshots/phase16-phone-volume.png`);
  - the gauge was checked at 47, 62 and 80 °C: 117, 144 and 176 °F; at 80 °C the needle sits in the danger band with a bright reading (`screenshots/phase16-mirror.png`, at 62 °C).
