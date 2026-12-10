import io
import contextlib
import json
import unittest

import numpy as np

from mirror_voice import assistant as A
from mirror_voice.assistant import Assistant, SetupError
from mirror_voice.speech import SpeechError


class FakeSpeaker:
    def __init__(self):
        self.busy, self.stopped_at, self.played, self.opened = False, 0.0, [], 0

    def open(self, rate): self.opened += 1; self.busy = True
    def write(self, data): self.played.append(data)
    def finish(self, stop=False): self.busy = False
    def play(self, pcm, rate): self.played.append(b"chime")


class FakeVad:
    """Speech for the frames listed in `speech` (by frame index since the last reset)."""
    def __init__(self, speech, listens=99): self.speech, self.i, self.left = speech, 0, listens
    def reset_states(self): self.i = 0; self.left -= 1
    def predict(self, frame, frame_size=640):
        self.i += 1
        return 0.9 if self.left >= 0 and self.i in self.speech else 0.1


class FakeSpeech:
    def __init__(self, heard="what's the weather", fail_voice=False):
        self.heard, self.fail_voice, self.spoken = heard, fail_voice, []
    def transcribe(self, pcm): return self.heard
    def speak(self, text, previous_text="", cache=False):
        if self.fail_voice:
            raise SpeechError("voice: quota")
        self.spoken.append(text)
        yield b"\x00\x00" * 10


class FakeBrain:
    def __init__(self): self.asked = []
    def reply(self, heard, on_sentence):
        self.asked.append(heard)
        for s in ["It's seventy-eight and sunny.", "Nice day for a walk."]:
            on_sentence(s)
        return "It's seventy-eight and sunny. Nice day for a walk."


def make(**kw):
    cfg = {"chimes": False, "followUpSeconds": 0, **kw.pop("cfg", {})}
    a = Assistant(cfg, {}, mic=object(), wake=object(), vad=kw.pop("vad", FakeVad(set(range(2, 8)))),
                  speech=kw.pop("speech", FakeSpeech()), brain=kw.pop("brain", FakeBrain()), speaker=FakeSpeaker())
    a.frames = EndlessSilence()
    return a


class EndlessSilence:
    """The mic queue: always another 80 ms frame (what's said is decided by FakeVad)."""
    def get(self): return np.zeros(1280, dtype=np.int16)
    def get_nowait(self): return self.get()
    def empty(self): return True
    def full(self): return False


def events(fn):
    out = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
        fn()
    return [json.loads(line) for line in out.getvalue().splitlines()]


class FakeRouter:
    def __init__(self, reply): self.reply, self.heard = reply, []
    def handle(self, heard): self.heard.append(heard); return self.reply


class AssistantTest(unittest.TestCase):
    def test_local_answer_skips_claude(self):
        a = make()
        a.router = FakeRouter("Screen off.")
        events(a.converse)
        self.assertEqual(a.brain.asked, [])
        self.assertEqual(a.speech.spoken, ["Screen off."])
        self.assertEqual(a.speaker.opened, 1)

    def test_unmatched_goes_to_claude(self):
        a = make()
        a.router = FakeRouter(None)
        events(a.converse)
        self.assertEqual(a.brain.asked, ["what's the weather"])

    def test_full_turn(self):
        a = make()
        ev = events(a.converse)
        names = [e.get("state") or e["event"] for e in ev]
        self.assertEqual(names[:3], ["listening", "thinking", "heard"])
        self.assertEqual(sorted(names[3:]), ["reply", "speaking"])  # reply text and audio start race; both once
        self.assertEqual(a.brain.asked, ["what's the weather"])
        self.assertEqual(a.speech.spoken, ["It's seventy-eight and sunny.", "Nice day for a walk."])
        self.assertEqual(a.speaker.opened, 1)  # one continuous playback for the whole reply

    def test_nobody_talks(self):
        a = make(vad=FakeVad(set()))
        ev = events(a.converse)
        self.assertEqual([e.get("state") for e in ev], ["listening"])
        self.assertEqual(a.brain.asked, [])

    def test_never_mind(self):
        a = make(speech=FakeSpeech(heard="Never mind."))
        events(a.converse)
        self.assertEqual(a.brain.asked, [])

    def test_follow_up_without_wake_word(self):
        a = make(cfg={"followUpSeconds": 3}, vad=FakeVad(set(range(2, 8)), listens=2))
        ev = events(a.converse)
        self.assertEqual(len(a.brain.asked), 2)  # a question, a follow-up, then quiet
        self.assertTrue(any(e.get("followUp") for e in ev))

    def test_voice_failure_raises_after_cleanup(self):
        a = make(speech=FakeSpeech(fail_voice=True))
        with self.assertRaises(SpeechError):
            events(a.converse)
        self.assertFalse(a.speaker.busy)

    def test_listen_ends_after_pause(self):
        a = make(vad=FakeVad({1, 2, 3}), cfg={"endSilenceMs": 400})
        audio = a.listen(5)
        self.assertEqual(len(audio), 1280 * (3 + 5))  # 3 speech frames + 5 quiet frames (400 ms)

    def test_missing_keys(self):
        with self.assertRaises(SetupError):
            Assistant({}, {}, mic=object(), wake=object(), vad=object(), speaker=FakeSpeaker())

    def test_mute_while_speakers_play(self):
        a = make()
        A.playback_active = lambda card: False
        self.assertFalse(a.muted())
        a.speaker.busy = True
        self.assertTrue(a.muted())


if __name__ == "__main__":
    unittest.main()
