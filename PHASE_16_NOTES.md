# Phase 16 — phone volume slider, Pi temperature line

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

## Pi temperature (MMM-PiTemp, top_left, right after MMM-Stock)
- The helper reads `/sys/class/thermal/thermal_zone0/temp` every 15 s. Cost: one ~6-byte sysfs read and one tiny socket message. The screen updates the line's textContent in place, with no module re-render. That's negligible on a Pi 4, so 15 s was kept as asked.
- Shown as `Pi 130°F`, small and grey. From `hotC` (75 °C) it turns bright white; the heat guard powers off at 85 °C.
- Fail soft: the last good value stays with "◌ stale"; with no reading ever it shows `Pi --°F`.
- The unit, interval, threshold and file path are all in config.

## Verified
- `npm test` passes: 233 tests.
  - Volume: argv, validation, re-apply at start, preview, hidden without a card.
  - Settings sanitize; temp parse, fail-soft and stale; config placement.
- Dev server, with a fake `amixer` on PATH and a fake temp file:
  - the slider showed 55%; moving it to 35% ran `-M -q sset PCM 35% unmute` and saved it (`screenshots/phase16-phone-volume.png`);
  - the mirror shows `Pi 130°F` under the ticker for 54.3 °C (`screenshots/phase16-mirror.png`).
