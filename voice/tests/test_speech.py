import unittest
from unittest import mock

import numpy as np
import requests

from mirror_voice.speech import ElevenLabs, SpeechError


class Resp:
    status_code = 200
    def json(self): return {"text": " hello there "}


def make():
    return ElevenLabs("k", "v", "tts", "stt")


class TranscribeTest(unittest.TestCase):
    pcm = np.zeros(1600, dtype=np.int16)

    def test_retries_once_after_a_timeout(self):
        e = make()
        e.http = mock.Mock(post=mock.Mock(side_effect=[requests.ReadTimeout(), Resp()]))
        self.assertEqual(e.transcribe(self.pcm), "hello there")
        self.assertEqual(e.http.post.call_count, 2)

    def test_gives_a_plain_message_after_two_timeouts(self):
        e = make()
        e.http = mock.Mock(post=mock.Mock(side_effect=requests.ReadTimeout()))
        with self.assertRaisesRegex(SpeechError, "didn't answer in time.*internet"):
            e.transcribe(self.pcm)
        self.assertEqual(e.http.post.call_count, 2)


if __name__ == "__main__":
    unittest.main()
