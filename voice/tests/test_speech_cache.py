import os
import tempfile
import unittest
from unittest import mock

from mirror_voice import speech


class CacheTest(unittest.TestCase):
    def test_second_time_is_free(self):
        e = speech.ElevenLabs("k", "voice", "model", "stt")
        calls = []

        def fake(text, previous_text="", *voice):
            calls.append(text)
            e.chars += len(text)
            yield b"\x01\x00" * 100
        with tempfile.TemporaryDirectory() as d, mock.patch.object(speech, "CACHE_DIR", d), mock.patch.object(e, "_speak", fake):
            first = b"".join(e.speak("Screen off.", cache=True))
            second = b"".join(e.speak("Screen off.", cache=True))
            self.assertEqual(first, second)
            self.assertEqual(calls, ["Screen off."])  # the second one never reached ElevenLabs
            self.assertEqual(e.take_usage(), {"chars": 11, "stt_seconds": 0.0, "cached_phrases": 1})
            b"".join(e.speak("Not saved.", cache=False))
            b"".join(e.speak("Not saved.", cache=False))
            self.assertEqual(calls.count("Not saved."), 2)
            self.assertEqual(len(os.listdir(d)), 1)
            b"".join(e.speak("Screen off.", cache=True, voice_id="other", language="es"))  # another voice: its own copy
            self.assertEqual(calls.count("Screen off."), 2)


if __name__ == "__main__":
    unittest.main()
