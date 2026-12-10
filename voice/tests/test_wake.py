import os
import tempfile
import unittest
from unittest import mock

import numpy as np

from mirror_voice import wake


class FakeEngine:
    frame_length = 512

    def __init__(self, hit_at):
        self.hit_at, self.n = hit_at, 0

    def process(self, chunk):
        assert len(chunk) == 512
        self.n += 1
        return 0 if self.n == self.hit_at else -1


class WakeTest(unittest.TestCase):
    def test_porcupine_rechunks_80ms_frames(self):
        p = wake.Porcupine("k", "/x/hey-mirror_en_raspberry-pi_v4_0_0.ppn", engine=FakeEngine(hit_at=5))
        self.assertEqual(p.name, "hey-mirror")
        scores = [p.predict(np.zeros(1280, dtype=np.int16)) for _ in range(3)]  # 3840 samples = 7.5 chunks
        self.assertEqual(scores, [0.0, 1.0, 0.0])
        p.reset()
        self.assertEqual(len(p.buf), 0)

    def test_choose(self):
        with tempfile.NamedTemporaryFile(suffix=".ppn") as f:
            with mock.patch.object(wake, "Porcupine", lambda key, path, s: ("porcupine", key, path, s)), \
                    mock.patch.object(wake, "OpenWakeWord", lambda name: ("oww", name)):
                self.assertEqual(wake.choose({}, {}, f.name, "/nope.onnx"), ("oww", "hey_jarvis"))  # no key yet
                self.assertEqual(wake.choose({}, {"PICOVOICE_ACCESS_KEY": "k"}, f.name, f.name), ("porcupine", "k", f.name, 0.5))
                self.assertEqual(wake.choose({"wakeWord": "alexa"}, {"PICOVOICE_ACCESS_KEY": "k"}, f.name), ("oww", "alexa"))
                self.assertEqual(wake.choose({}, {"PICOVOICE_ACCESS_KEY": "k"}, "/nope.ppn", "/nope.onnx"), ("oww", "hey_jarvis"))
                self.assertEqual(wake.choose({}, {}, "/nope.ppn", f.name), ("oww", f.name))  # bundled Hey Mirror
                self.assertEqual(wake.choose({"wakeWord": "hey_mirror"}, {}, f.name, f.name), ("oww", f.name))
                self.assertEqual(wake.choose({"wakeWord": "alexa"}, {}, f.name, f.name), ("oww", "alexa"))
                with self.assertRaises(RuntimeError):
                    wake.choose({"wakeWord": "custom"}, {}, f.name)


if __name__ == "__main__":
    unittest.main()
