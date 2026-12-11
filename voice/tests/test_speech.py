import time
import unittest
from unittest import mock

import numpy as np
import requests

from mirror_voice.speech import ElevenLabs, SpeechError


class Resp:
    status_code = 200
    def json(self): return {"text": " hello there "}


def make():
    e = ElevenLabs("k", "v", "tts", "stt")
    e.last_used = time.monotonic()
    return e


class FreshTest(unittest.TestCase):
    def test_idle_connection_is_replaced_before_use(self):
        e = make()
        old = e.http
        new = mock.Mock(post=mock.Mock(return_value=Resp()), headers={})
        e.last_used = time.monotonic() - 60
        with mock.patch("mirror_voice.speech.requests.Session", return_value=new):
            e.transcribe(np.zeros(1600, dtype=np.int16))
        self.assertIs(e.http, new)
        new.post.assert_called_once()
        self.assertIsNot(e.http, old)

    def test_retry_uses_a_new_connection(self):
        e = make()
        sessions = []
        def fresh():
            m = mock.Mock(post=mock.Mock(return_value=Resp()))
            sessions.append(m)
            e.http = m
        e.http = mock.Mock(post=mock.Mock(side_effect=requests.ReadTimeout()))
        e.last_used = time.monotonic()
        with mock.patch.object(e, "fresh", fresh):
            self.assertEqual(e.transcribe(np.zeros(1600, dtype=np.int16)), "hello there")
        self.assertEqual(len(sessions), 1)


class TranscribeTest(unittest.TestCase):
    pcm = np.zeros(1600, dtype=np.int16)

    def test_retries_once_after_a_timeout(self):
        e = make()
        e.http = mock.Mock(post=mock.Mock(side_effect=[requests.ReadTimeout(), Resp()]))
        with mock.patch.object(e, "fresh"):
            self.assertEqual(e.transcribe(self.pcm), "hello there")
        self.assertEqual(e.http.post.call_count, 2)

    def test_gives_a_plain_message_after_two_timeouts(self):
        e = make()
        e.http = mock.Mock(post=mock.Mock(side_effect=requests.ReadTimeout()))
        with mock.patch.object(e, "fresh"), self.assertRaisesRegex(SpeechError, "didn't answer in time.*internet"):
            e.transcribe(self.pcm)
        self.assertEqual(e.http.post.call_count, 2)


if __name__ == "__main__":
    unittest.main()
