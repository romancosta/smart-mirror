import io
import contextlib
import json
import os
import tempfile
import unittest
from unittest import mock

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
    def speak(self, text, previous_text="", cache=False, **voice):
        if self.fail_voice:
            raise SpeechError("voice: quota")
        self.spoken.append(text)
        self.voices = getattr(self, "voices", []) + [voice]
        yield b"\x00\x00" * 10


class FakeBrain:
    def __init__(self): self.asked = []
    def reply(self, heard, on_sentence, follow_up=False):
        self.asked.append(heard)
        self.follow_ups = getattr(self, "follow_ups", []) + [follow_up]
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

    def test_wake_needs_a_sustained_score(self):
        class Scores:
            def __init__(self, scores): self.scores = iter(scores)
            def predict(self, frame): return next(self.scores)
            def reset(self): pass
        a = make()
        a.wake = Scores([0.9, 0.1, 0.6, 0.7])  # a one-frame spike, then a real two-frame hold
        a.muted = lambda: False
        a.music = None
        events(a.wait_for_wake)
        self.assertEqual(next(a.wake.scores, "done"), "done")

    def test_greeting_replaces_chime_and_spanish_gets_its_voice(self):
        a = make(cfg={"greetings": ["¿Qué bola, asere?"], "spanishVoiceId": "es-voice"}, vad=FakeVad(set()))
        a.drain = lambda: a.speech.spoken.append("<drained>")
        events(a.converse)
        self.assertEqual(a.speech.spoken[:2], ["¿Qué bola, asere?", "<drained>"])  # said, then the mic's copy dropped
        self.assertEqual(a.speech.voices[0], {"model": "eleven_v4", "language": "es", "voice_id": "es-voice"})
        self.assertEqual(a._greeting_voice("Hey, what's up?")["voice_id"], None)

    def test_greeting_chances_come_from_the_phone_settings(self):
        a = make(cfg={"greetings": ["a", "b", "c", "d", "e", "f"]})
        path = os.path.join(tempfile.mkdtemp(), "settings.json")

        def weights(saved):
            if saved is not None:
                with open(path, "w", encoding="utf-8") as f:
                    f.write(saved)
            with mock.patch.object(A, "SETTINGS_FILE", path), mock.patch.object(A.random, "choices", return_value=["d"]) as choices, \
                    contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(a._pick_greeting(), "d")
            return [round(w, 1) for w in choices.call_args.args[1]]

        even = [16.7] * 6
        self.assertEqual(weights(None), even)  # nothing saved yet
        self.assertEqual(weights('{"version": 1}'), even)  # saved before this setting existed
        self.assertEqual(weights("{broken"), even)
        odds = [{"text": "d", "percent": 35}, {"text": "not a greeting", "percent": 50}]
        self.assertEqual(weights(json.dumps({"greetings": {"odds": odds}})), [13, 13, 13, 35, 13, 13])

    def test_your_recording_replaces_the_voice(self):
        import os, tempfile, wave
        d = tempfile.mkdtemp()
        old, A.GREETINGS_DIR = A.GREETINGS_DIR, d
        self.addCleanup(setattr, A, "GREETINGS_DIR", old)
        text = "¿Qué bola, asere?"
        a = make(cfg={"greetings": [text]}, vad=FakeVad(set()))
        self.assertIsNone(a._recording(text))
        # sha1 of the NFC text, 16 hex digits
        with wave.open(os.path.join(d, "2ccc063cc36fbb04.wav"), "wb") as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(24000); w.writeframes(b"\x01\x00" * 2400)
        self.assertEqual(len(a._recording(text) or b""), 4800)
        played = []
        a.speaker.play = lambda pcm, rate: played.append((len(pcm), rate))
        a._prepare_greetings()
        events(a.converse)
        self.assertEqual(played[0], (4800, 24000))
        self.assertEqual(a.speech.spoken, [], "no computer voice, no credits")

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

    def test_dismissal_ends_the_conversation(self):
        a = make(cfg={"followUpSeconds": 3}, speech=FakeSpeech(heard="I didn't say anything. Be quiet."))
        ev = events(a.converse)
        self.assertEqual((a.brain.asked, a.speech.spoken), ([], []))
        self.assertEqual(sum(e.get("state") == "listening" for e in ev), 1)

    def test_background_speech_ends_the_conversation_silently(self):
        class Ignores(FakeBrain):
            ended = True
            def reply(self, heard, on_sentence, follow_up=False): self.asked.append(heard); return ""
        a = make(cfg={"followUpSeconds": 3}, brain=Ignores())
        ev = events(a.converse)
        self.assertEqual((len(a.brain.asked), a.speech.spoken), (1, []))
        self.assertFalse(any(e["event"] == "reply" for e in ev))

    def test_follow_ups_are_limited(self):
        a = make(cfg={"followUpSeconds": 3, "maxFollowUps": 2})
        events(a.converse)
        self.assertEqual(a.brain.follow_ups, [False, True, True])

    def test_dismissal_pauses_music_and_ends(self):
        a = make(cfg={"followUpSeconds": 3}, speech=FakeSpeech(heard="Be quiet."))
        a.music = mock.Mock(active=True, playing=False)
        a.router = FakeRouter("Paused.")
        a.router.handle = lambda heard: (a.router.heard.append(heard), setattr(a.music, "active", False), "Paused.")[-1]
        events(a.converse)
        self.assertEqual(a.router.heard, ["pause"])

    def test_voice_failure_raises_after_cleanup(self):
        a = make(speech=FakeSpeech(fail_voice=True))
        with self.assertRaises(SpeechError):
            events(a.converse)
        self.assertFalse(a.speaker.busy)

    def test_listen_ends_after_pause(self):
        a = make(vad=FakeVad({1, 2, 3}), cfg={"endSilenceMs": 400})
        audio = a.listen(5)
        self.assertEqual(len(audio), 1280 * (3 + 5))  # 3 speech frames + 5 quiet frames (400 ms)

    def test_a_thinking_pause_does_not_end_the_question(self):
        # speech, 1.3 s of quiet (16 frames), more speech, then a real pause: one recording with both parts
        a = make(vad=FakeVad({1, 2, 3} | {20, 21, 22}))
        audio = a.listen(5)
        self.assertEqual(len(audio), 1280 * 29)  # both parts, ending 8 frames (a short margin) after the last speech frame

    def test_quieter_trailing_words_still_count_as_speech(self):
        class Soft(FakeVad):
            def predict(self, frame, frame_size=640):
                self.i += 1
                return {1: 0.9, 2: 0.9, 3: 0.35, 4: 0.35}.get(self.i, 0.1)  # 0.35 is below the start bar but fine mid-speech
        a = make(vad=Soft(set()), cfg={"endSilenceMs": 400})
        self.assertEqual(len(a.listen(5)), 1280 * (4 + 5))  # frame 4 was kept as speech; the pause is counted from there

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
