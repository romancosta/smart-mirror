"""ElevenLabs: speech-to-text (Scribe) and natural text-to-speech, over plain HTTPS."""
import io
import wave

import numpy as np
import requests

API = "https://api.elevenlabs.io/v1"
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


class ElevenLabs:
    def __init__(self, key: str, voice_id: str, tts_model: str, stt_model: str, language: str = "en", timeout: float = 20):
        self.voice_id, self.tts_model, self.stt_model, self.language, self.timeout = voice_id, tts_model, stt_model, language, timeout
        self.http = requests.Session()
        self.http.headers["xi-api-key"] = key
        self.chars, self.stt_seconds = 0, 0.0  # what this turn has used so far (see take_usage)

    def take_usage(self) -> dict:
        u, (self.chars, self.stt_seconds) = {"chars": self.chars, "stt_seconds": round(self.stt_seconds, 1)}, (0, 0.0)
        return u

    def transcribe(self, pcm: np.ndarray) -> str:
        data = {"model_id": self.stt_model, "tag_audio_events": "false"}
        if self.language:
            data["language_code"] = self.language
        try:
            r = self.http.post(f"{API}/speech-to-text", data=data,
                               files={"file": ("speech.wav", to_wav(pcm), "audio/wav")}, timeout=self.timeout)
        except requests.RequestException as e:
            raise SpeechError(f"speech-to-text: no connection ({type(e).__name__})") from None
        if r.status_code != 200:
            raise _explain(r, "speech-to-text")
        self.stt_seconds += len(pcm) / 16000
        return (r.json().get("text") or "").strip()

    def speak(self, text: str, previous_text: str = ""):
        """Yields raw PCM (24 kHz, 16-bit mono) as it arrives."""
        body = {"text": text, "model_id": self.tts_model}
        if previous_text:
            body["previous_text"] = previous_text[-500:]  # keeps the tone even across sentences
        try:
            r = self.http.post(f"{API}/text-to-speech/{self.voice_id}/stream", params={"output_format": f"pcm_{TTS_RATE}"},
                               json=body, stream=True, timeout=self.timeout)
        except requests.RequestException as e:
            raise SpeechError(f"voice: no connection ({type(e).__name__})") from None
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
