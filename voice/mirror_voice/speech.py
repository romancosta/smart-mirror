"""ElevenLabs: speech-to-text (Scribe) and natural text-to-speech, over plain HTTPS."""
import hashlib
import io
import time
import os
import wave

import numpy as np
import requests

API = "https://api.elevenlabs.io/v1"
CACHE_DIR = os.path.join(os.path.dirname(__file__), "..", "..", "data", "tts-cache")  # data/ is not in git
CACHE_MAX_FILES = 400
TTS_RATE = 24000  # pcm_24000: raw 16-bit mono, streams straight into aplay (works on every plan)


class SpeechError(RuntimeError):
    pass


def _explain(resp: requests.Response, what: str) -> SpeechError:
    if resp.status_code == 401:
        return SpeechError(f"{what}: the ElevenLabs key was rejected (re-run scripts/setup-voice.sh)")
    if resp.status_code in (402, 429):
        return SpeechError(f"{what}: ElevenLabs quota or rate limit reached ({resp.status_code})")
    detail = ""
    try:
        detail = str(resp.json().get("detail", ""))[:200]
    except ValueError:
        pass
    return SpeechError(f"{what}: ElevenLabs answered {resp.status_code} {detail}".strip())


def to_wav(pcm: np.ndarray, rate: int = 16000) -> bytes:
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm.astype(np.int16).tobytes())
    return out.getvalue()


IDLE_REFRESH_S = 20  # a connection idle longer than this is replaced before use


class ElevenLabs:
    def __init__(self, key: str, voice_id: str, tts_model: str, stt_model: str, language: str = "en", timeout: float = 25):
        self.voice_id, self.tts_model, self.stt_model, self.language, self.timeout = voice_id, tts_model, stt_model, language, (5, timeout)
        self.key = key
        self.http, self.last_used = None, 0.0
        self.fresh()
        self.chars, self.stt_seconds, self.cached_phrases = 0, 0.0, 0  # what this turn has used so far (see take_usage)

    def fresh(self):
        """A new connection pool. The router (or ElevenLabs) silently drops idle kept-alive connections, and the next
        request on a dropped one hangs until it times out: so never reuse a connection that has been idle."""
        if self.http is not None:
            self.http.close()
        self.http = requests.Session()
        self.http.headers["xi-api-key"] = self.key

    def _ready(self):
        if time.monotonic() - self.last_used > IDLE_REFRESH_S:
            self.fresh()
        self.last_used = time.monotonic()

    def take_usage(self) -> dict:
        u = {"chars": self.chars, "stt_seconds": round(self.stt_seconds, 1), "cached_phrases": self.cached_phrases}
        self.chars, self.stt_seconds, self.cached_phrases = 0, 0.0, 0
        return u

    def transcribe(self, pcm: np.ndarray) -> str:
        data = {"model_id": self.stt_model, "tag_audio_events": "false"}
        if self.language:
            data["language_code"] = self.language
        wav = to_wav(pcm)
        for attempt in (1, 2):  # a slow or dropped connection gets one more try, on a fresh connection
            if attempt == 1:
                self._ready()
            else:
                self.fresh()
            try:
                r = self.http.post(f"{API}/speech-to-text", data=data, files={"file": ("speech.wav", wav, "audio/wav")},
                                   timeout=(self.timeout[0], 15 if attempt == 1 else self.timeout[1]))
                self.last_used = time.monotonic()
                break
            except requests.RequestException as e:
                if attempt == 2:
                    what = "ElevenLabs didn't answer in time" if isinstance(e, requests.Timeout) else "couldn't reach ElevenLabs"
                    raise SpeechError(f"speech-to-text: {what} ({type(e).__name__}); check the Pi's internet") from None
        if r.status_code != 200:
            raise _explain(r, "speech-to-text")
        self.stt_seconds += len(pcm) / 16000
        return (r.json().get("text") or "").strip()

    def _cache_path(self, text: str, voice_id, model, language) -> str:
        key = f"{voice_id or self.voice_id}|{model or self.tts_model}|{text}" + (f"|{language}" if language else "")
        return os.path.join(CACHE_DIR, f"{hashlib.sha1(key.encode()).hexdigest()}.pcm")

    def speak(self, text: str, previous_text: str = "", cache: bool = False, voice_id=None, model=None, language=None):
        """Yields raw PCM (24 kHz, 16-bit mono) as it arrives. cache=True: a fixed phrase, paid for once and replayed after.
        voice_id / model / language override the defaults for this phrase (language: e.g. "es")."""
        path = self._cache_path(text, voice_id, model, language) if cache else None
        if path and os.path.isfile(path):
            self.cached_phrases += 1
            with open(path, "rb") as f:
                while chunk := f.read(8192):
                    yield chunk
            return
        kept = [] if path else None
        for chunk in self._speak(text, previous_text, voice_id, model, language):
            if kept is not None:
                kept.append(chunk)
            yield chunk
        if kept:
            try:
                os.makedirs(CACHE_DIR, exist_ok=True)
                if len(os.listdir(CACHE_DIR)) < CACHE_MAX_FILES:
                    tmp = f"{path}.tmp"
                    with open(tmp, "wb") as f:
                        f.write(b"".join(kept))
                    os.replace(tmp, path)
            except OSError:
                pass

    def _speak(self, text: str, previous_text: str = "", voice_id=None, model=None, language=None):
        body = {"text": text, "model_id": model or self.tts_model}
        if language:
            body["language_code"] = language
        if previous_text:
            body["previous_text"] = previous_text[-500:]  # keeps the tone even across sentences
        self._ready()
        for attempt in (1, 2):  # nothing has been played yet, so a dropped connection can safely be retried
            try:
                r = self.http.post(f"{API}/text-to-speech/{voice_id or self.voice_id}/stream", params={"output_format": f"pcm_{TTS_RATE}"},
                                   json=body, stream=True, timeout=self.timeout)
                break
            except requests.RequestException as e:
                if attempt == 2:
                    raise SpeechError(f"voice: no connection ({type(e).__name__})") from None
                self.fresh()
        with r:
            if r.status_code != 200:
                raise _explain(r, "voice")
            self.chars += len(text)
            odd = b""
            for chunk in r.iter_content(chunk_size=4096):
                chunk = odd + chunk
                cut = len(chunk) - len(chunk) % 2  # never split a 16-bit sample
                odd = chunk[cut:]
                if cut:
                    yield chunk[:cut]
