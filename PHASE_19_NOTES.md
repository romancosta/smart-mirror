# Phase 19 — voice assistant (stage 1: conversation)

**Ask:** a wake word on the Pi, speech-to-text, Claude for the answer, and a natural cloud voice for the reply, streamed sentence by sentence. Short spoken-style answers. Ignore the plain USB mic while the speakers play. A small listening / thinking / speaking indicator on the mirror. Mirror commands by voice come in stage 2.

## Pieces
- `voice/mirror_voice/` (Python, in its own venv at `voice/.venv`):
  - `assistant.py`: the loop. Wake word ([openWakeWord](https://github.com/dscripka/openWakeWord) "hey_jarvis", ONNX) → record until ~0.8 s of quiet (Silero voice-activity model shipped with openWakeWord) → transcribe → answer → listen ~6 s for a follow-up.
  - `speech.py`: ElevenLabs Scribe (`scribe_v3`) for speech-to-text; ElevenLabs streaming TTS (`eleven_flash_v2_5`, raw 24 kHz PCM) piped straight into `aplay`.
  - `brain.py`: Claude (`claude-opus-5-5`, effort `low`) through the Messages API, streamed. `text.py` cuts the stream into sentences and each one is voiced while the next is still being written. Optional web search tool. Server-side refusal fallback enabled. The conversation is kept for follow-ups and started fresh after 5 quiet minutes (append-only, never trimmed).
  - `audio.py`: `arecord` in, `aplay` out, USB mic auto-detected from `/proc/asound/cards`.
- `modules/MMM-Voice`: the node helper starts the Python process and restarts it with a growing wait (1 s → 60 s) if it crashes. It doesn't restart on exit code 3, which means "needs setup" (no keys, no mic). The front end shows the pill.
- `scripts/setup-voice.sh`: venv + packages, wake-word models, mic test, keys (hidden input, checked against both APIs, saved to `data/voice.env` mode 600). `update.sh` runs it with `--refresh`, which only updates packages, and only on a mirror where it was set up.

## Choices
- **ElevenLabs over OpenAI for the voice:** the most natural voices, one key for both listening and speaking, and a free tier. OpenAI is retiring its plain text-to-speech models on 2027-01-06.
- **Echo:** there's no echo cancelling, so the mic is muted rather than filtered. Frames are dropped while this assistant plays, or while anything else plays on the `Headphones` card (`/proc/asound/.../status` = RUNNING), plus 350 ms after. The wake-word detector is reset before it listens again. No barge-in for now: it would need echo cancelling or a headset-style mic.
- **openwakeword is installed with `--no-deps`:** its `tflite-runtime` dependency has no build for Python 3.13. The ONNX runtime is used instead.
- The wake word is the ready-made "hey_jarvis". A custom "hey mirror" would need a trained model.

## Verified
- Python unit tests (`cd voice && .venv/bin/python -m unittest discover -s tests -t .`): sentence splitting, markdown stripping, mic detection, the full turn with fakes (states, one continuous playback, follow-ups, "never mind", voice failure cleanup), Claude request shape and the tool round trip.
- The request body was checked against the real Anthropic SDK with a mock transport (model, effort, fallbacks beta, web search tool).
- The real openWakeWord + VAD models load and run (~3 ms per 80 ms frame on a desktop CPU).
- `tests/voice.test.js`: the process supervisor (not-set-up, JSON relay, restart backoff, no restart on setup errors, command replies).
- Not tested here: a real mic, the speakers and live API calls. That needs the Pi and Ro's keys.
