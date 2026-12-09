"""Wake-word engines. Both take 80 ms frames of 16 kHz audio and return a 0-1 score.

- Built-in openWakeWord models ("hey_jarvis", ...): no account needed.
- A custom phrase made in the Picovoice Console (Porcupine): data/wake-word.ppn + PICOVOICE_ACCESS_KEY in
  data/voice.env (scripts/setup-voice.sh --wake-word). Runs offline on the Pi.
"""
import os

import numpy as np

CUSTOM_FILE = os.path.join(os.path.dirname(__file__), "..", "..", "data", "wake-word.ppn")


class OpenWakeWord:
    def __init__(self, name: str):
        from openwakeword.model import Model
        self.name = name
        self.model = Model(wakeword_models=[name], inference_framework="onnx")

    def predict(self, frame: np.ndarray) -> float:
        return float(self.model.predict(frame).get(self.name, 0))

    def reset(self):
        self.model.reset()


class Porcupine:
    def __init__(self, access_key: str, keyword_path: str, sensitivity: float = 0.5, engine=None):
        if engine is None:
            import pvporcupine
            engine = pvporcupine.create(access_key=access_key, keyword_paths=[keyword_path], sensitivities=[sensitivity])
        self.engine = engine
        self.name = os.path.basename(keyword_path).split("_")[0]
        self.buf = np.zeros(0, dtype=np.int16)

    def predict(self, frame: np.ndarray) -> float:
        self.buf = np.concatenate([self.buf, frame])
        n = self.engine.frame_length
        hit = False
        while len(self.buf) >= n:
            chunk, self.buf = self.buf[:n], self.buf[n:]
            hit = self.engine.process(chunk) >= 0 or hit
        return 1.0 if hit else 0.0

    def reset(self):
        self.buf = np.zeros(0, dtype=np.int16)


def choose(cfg: dict, keys: dict, custom_file: str = CUSTOM_FILE):
    """wakeWord "auto" (default): your custom phrase when it's set up, otherwise "hey_jarvis".
    Any other value: that built-in openWakeWord model, or "custom" to require the custom phrase."""
    want = cfg.get("wakeWord") or "auto"
    custom_ready = os.path.isfile(custom_file) and keys.get("PICOVOICE_ACCESS_KEY")
    if want == "custom" or (want == "auto" and custom_ready):
        if not custom_ready:
            raise RuntimeError("custom wake word not set up: run ~/smart-mirror/scripts/setup-voice.sh --wake-word")
        # Porcupine's sensitivity: higher = wakes more easily (and more often by mistake)
        return Porcupine(keys["PICOVOICE_ACCESS_KEY"], custom_file, cfg.get("customSensitivity", 0.5))
    return OpenWakeWord("hey_jarvis" if want == "auto" else want)
