# Phase 14: Sound through the mirror's speakers

## Tested on the Pi (2026-12-08, by the local session)
- The speakers (the mirror's original amp board) are on the Pi 4's **3.5 mm jack**: ALSA card 0 `Headphones` (bcm2835), device `plughw:CARD=Headphones,DEV=0`. Left and right are correct.
- A comfortable level is **55% on the mapped scale** (`amixer -c Headphones -M sset PCM 55% unmute`, about -11.6 dB).
  - The raw scale is linear in dB on bcm2835: raw 40% is about -60 dB, which is nearly silent. Everything here uses `-M`.
- Already true on that Pi: alsa-utils installed, `admin` in the `audio` group, `dtparam=audio=on`, no PipeWire or PulseAudio.
- `alsa-restore.service` is active but only saves the volume on a clean shutdown, hence `alsactl store`.

## Built
- **`scripts/setup-audio.sh`** (called by `install.sh`, also runnable alone; honors `--dry-run`/`DRY_RUN=1`):
  - adds the user to the `audio` group;
  - makes sure `dtparam=audio=on` is in config.txt, via the new `config_txt_set`: idempotent, replaces `=off` in place, otherwise appends under `[all]`, backs up the original to `config.txt.mirror-backup`;
  - writes `/etc/asound.conf` (default PCM and control = card **by name** `Headphones`; a foreign file is backed up once);
  - sets the mapped volume and unmutes, then runs `sudo alsactl store`.
  - If the card isn't present yet (the jack was just turned on), it says to reboot and run `set-volume.sh`.
- **`install.sh`**: `alsa-utils` added to the packages. `MIRROR_VOLUME` (env, then `.env`, then the default 55) is validated as 0–100 and saved to `.env`. The final summary mentions the sound scripts.
- **`scripts/set-volume.sh <0-100>`**: validates the input, sets the mapped volume, runs `alsactl store`, and saves `MIRROR_VOLUME` in `.env`.
- **`scripts/test-audio.sh`**: `timeout 15 speaker-test -D plughw:CARD=Headphones,DEV=0 -c 2 -t wav -l 1`.
- **`scripts/lib/audio.sh`**: card and device name, `volume_valid`, `audio_set_volume`, `audio_store`, `audio_level`, `write_asound_conf`.
- **`diagnose.sh` → "audio"**: `aplay -l` cards; Headphones PCM level and mute (mapped); `audio` group; `dtparam=audio=on`; ALSA default; saved volume.
- `.env.example`: `MIRROR_VOLUME=55`. README: a new "Sound" section, and audio is removed from "Not built yet". The voice assistant and mic are untouched.

## Tests (`tests/deploy.test.js`)
- The installer dry-run lists every audio step.
- `MIRROR_VOLUME` is configurable; 101, -1, words and decimals are rejected.
- `config_txt_set`: not inside `[cm4]`, idempotent, `off` → `on` in place.
- `asound.conf`: by name and never by number; backup taken once.
- `set-volume`: rejects 101/-5/abc/5.5/50%/1000 without touching anything; 070 → `-M sset PCM 70% unmute` and `alsactl store`; 0 and 100 accepted; no argument → the saved level.
- `test-audio`: exact `speaker-test` arguments and the 15 s cap.
- Suite: **211 passing**.

## On the existing Pi
The Pi already has the jack, the group and the packages. The new parts are `/etc/asound.conf` and the stored volume. Run them once with `~/smart-mirror/scripts/setup-audio.sh` (no reinstall needed), then `~/smart-mirror/scripts/test-audio.sh`.
