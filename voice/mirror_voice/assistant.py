"""The listen -> think -> speak loop.

Plain USB mic, no echo cancelling: so the mic is ignored whenever anything plays on the speakers (this voice, a game
sound, ...) and for a moment after, and the wake-word detector is reset before it listens again.
"""
import hashlib
import json
import os
import queue
import random
import re
import threading
import time
import unicodedata
import wave
from datetime import datetime

import numpy as np

from . import protocol
from .audio import FRAME, RATE, Mic, Speaker, chime, playback_active, resolve_mic, set_mic_gain
from .dismiss import dismissal
from .local import LocalRouter
from .speech import TTS_RATE, ElevenLabs, SpeechError

FRAME_S = FRAME / RATE
DEFAULT_VOICE = "onwK4e9ZLuTAKqWW03F9"  # a built-in ElevenLabs voice; yours: setup-voice.sh --keys, or voiceId in config.js
USAGE_LOG = os.path.join(os.path.dirname(__file__), "..", "..", "data", "voice-usage.jsonl")  # data/ is not in git
GREETINGS_DIR = os.path.join(os.path.dirname(__file__), "..", "..", "data", "greetings")  # your recordings, from the phone page
SETTINGS_FILE = os.path.join(os.path.dirname(__file__), "..", "..", "data", "settings.json")  # saved by the phone page
SPANISH = re.compile(r"[¿¡ñáéíóú]", re.I)  # a greeting with any of these is said by the Spanish voice

DEFAULTS = {
    "wakeWord": "auto",  # your custom phrase once set up (setup-voice.sh --wake-word), else "hey_jarvis"
    "micGain": 75,  # % of the USB mic's volume, set at every start (0 = leave it alone); raise if it barely hears you
    "wakeFrames": 2,  # the score must stay above the bar for this many 80 ms frames in a row: one-frame noise spikes don't count
    "wakeThreshold": 0.5,  # built-in wake words, 0-1: higher = fewer false wake-ups, but say it more clearly
    "customSensitivity": 0.5,  # custom wake word, 0-1: higher = wakes more easily
    "mic": "auto",  # first USB microphone; or an ALSA name like "plughw:CARD=Device,DEV=0"
    "speakerCard": "Headphones",  # mic is ignored while this card plays anything
    "speaker": "default",
    "startTimeout": 5,  # s to start talking after the wake word
    "followUpSeconds": 6,  # after a reply, keep listening this long for a follow-up (no wake word needed); 0 = off
    "maxFollowUps": 4,  # then the wake word is needed again; 0 = no limit
    "ignoreBackground": True,  # end the conversation silently when the speech wasn't meant for the mirror
    "endSilenceMs": 1800,  # this much quiet = you've finished speaking (a normal pause to think is fine)
    "maxListenSeconds": 30,
    "echoTailMs": 350,  # keep ignoring the mic this long after the speakers go quiet
    "voiceThreshold": 0.5,  # 0-1 speech detector sensitivity
    "chimes": True,
    "greetings": [],  # one is said at random after the wake word, instead of the chime
    "spanishVoiceId": None,  # voice for Spanish greetings (None = the main voice)
    "greetingModel": "eleven_v4",  # greetings are saved after the first time, so the best model costs nothing extra
    "voiceId": None,  # None = the one saved by setup-voice.sh, else DEFAULT_VOICE
    "ttsModel": "eleven_flash_v2_5",
    "sttModel": "scribe_v3",
    "language": "",  # speech language; empty = detect it, so Spanish song names work inside English requests
    "music": True,  # Spotify on the mirror's speaker (needs scripts/setup-music.sh); not set up = ignored
    "musicDeviceName": "Mirror",  # the speaker's name in Spotify
    "musicWakeThreshold": 0.65,  # wake-word sensitivity while music plays (the mic hears the music too): higher = fewer false wake-ups
}


class SetupError(RuntimeError):
    pass


class Assistant:
    def __init__(self, cfg: dict, keys: dict, *, mic=None, wake=None, vad=None, speech=None, brain=None, speaker=None,
                 tools=None, run_tool=None, router=None, music=None):
        self.cfg = {**DEFAULTS, **cfg}
        if not brain and not keys.get("ANTHROPIC_API_KEY"):
            raise SetupError("no Anthropic key: run ~/smart-mirror/scripts/setup-voice.sh")
        if not speech and not keys.get("ELEVENLABS_API_KEY"):
            raise SetupError("no ElevenLabs key: run ~/smart-mirror/scripts/setup-voice.sh")
        try:
            if mic is None:
                device = resolve_mic(self.cfg["mic"])
                protocol.log(set_mic_gain(device, self.cfg["micGain"]))
                mic = Mic(device)
            self.mic = mic
        except RuntimeError as e:
            raise SetupError(str(e)) from None
        self.speaker = speaker or Speaker(self.cfg["speaker"])
        self.music = music
        if self.music is None and self.cfg.get("music"):
            from .spotify import Spotify
            sp = Spotify({"deviceName": self.cfg["musicDeviceName"]}, protocol.log,
                         on_state=lambda state: protocol.emit("music", **state))
            if sp.ready:
                self.music = sp
                sp.watch()
        if wake is None:
            from .wake import choose  # heavy imports: only on the Pi
            try:
                wake = choose(self.cfg, keys)
            except RuntimeError as e:
                raise SetupError(str(e)) from None
        if vad is None:
            from openwakeword.vad import VAD
            vad = VAD()
        self.wake, self.vad = wake, vad
        self.speech = speech or ElevenLabs(keys["ELEVENLABS_API_KEY"],
                                           self.cfg["voiceId"] or keys.get("ELEVENLABS_VOICE_ID") or DEFAULT_VOICE, self.cfg["ttsModel"],
                                           self.cfg["sttModel"], self.cfg["language"])
        if brain is None:
            from .brain import Brain
            tools = tools if tools is not None else self.cfg.get("mirrorTools") or []
            if tools and run_tool is None:
                run_tool = self._mirror_command
            status = self._mirror_status if tools else None
            if self.music:  # play_music / control_music for the requests the local rules don't understand
                from .spotify import Spotify
                mirror_run, mirror_names = run_tool, {t["name"] for t in tools}
                run_tool = lambda n, a: mirror_run(n, a) if n in mirror_names else self.music.run_tool(n, a)
                tools = [*tools, *Spotify.TOOLS]
                mirror_status = status
                status = lambda: "; ".join(x for x in ((mirror_status() if mirror_status else ""), self.music.status_line()) if x)
            brain = Brain(self.cfg, keys["ANTHROPIC_API_KEY"], protocol.log, tools=tools, run_tool=run_tool, status=status)
        self.brain = brain
        if router is None and self.cfg.get("localCommands", True) and tools:
            router = LocalRouter(tools, run_tool, status=self._mirror_status, timezone=self.cfg.get("timezone"), music=self.music)
        self.router = router
        self.frames: queue.Queue = queue.Queue(maxsize=int(20 / FRAME_S))

    # ---- microphone -------------------------------------------------------------------------------------------
    def _read_mic(self):
        while True:
            frame = self.mic.read()
            if self.frames.full():
                try:
                    self.frames.get_nowait()  # fell behind: drop the oldest audio, never block the mic
                except queue.Empty:
                    pass
            self.frames.put(frame)

    def muted(self) -> bool:
        # Spotify playing is not a reason to go deaf (that would make "Hey Mirror, pause" impossible): only the
        # mirror's own voice is ignored. The music itself is paused while you talk.
        music_on = bool(self.music and self.music.playing)
        if self.speaker.busy or (not music_on and playback_active(self.cfg["speakerCard"])):
            return True
        return time.monotonic() - self.speaker.stopped_at < self.cfg["echoTailMs"] / 1000

    def _wait_speaker_free(self, timeout: float = 2.0):
        """Spotify lets go of the speaker a moment after it's paused."""
        end = time.monotonic() + timeout
        while time.monotonic() < end and playback_active(self.cfg["speakerCard"]):
            time.sleep(0.1)

    def drain(self):
        while not self.frames.empty():
            self.frames.get_nowait()

    # ---- the loop ---------------------------------------------------------------------------------------------
    def run(self):
        self._prepare_greetings()
        self.mic.open()
        threading.Thread(target=self._read_mic, daemon=True).start()
        protocol.log(f"listening for '{getattr(self.wake, 'name', '?')}' on {self.mic.device}")
        while True:
            protocol.state("idle")
            self.wait_for_wake()
            if self.music:
                self.music.hush()  # the jack serves one program at a time: music pauses until the chat is over
                self._wait_speaker_free()
            try:
                self.converse()
            except Exception as e:  # one bad turn must never take the assistant down
                protocol.log(f"turn failed: {type(e).__name__}: {e}")
                protocol.state("error", message=self._short(e))
                self._sorry()
                time.sleep(2)
            self.speaker.finish()
            if self.music:
                problem = self.music.finish_turn()  # starts the music that was asked for, after the answer was spoken
                if problem:  # "Playing X" was already said: if it then fails, say so instead of staying silent
                    self._say(problem)

    def wait_for_wake(self):
        dirty, held = True, 0
        while True:
            frame = self.frames.get()
            if self.muted():
                dirty = True
                continue
            if dirty:  # forget whatever the detector heard while the speakers were playing
                self.wake.reset()
                dirty = False
            score = self.wake.predict(frame)
            bar = max(self.cfg["wakeThreshold"], self.cfg["musicWakeThreshold"]) if self.music and self.music.playing \
                else self.cfg["wakeThreshold"]
            held = held + 1 if score >= bar else 0
            if held >= self.cfg["wakeFrames"]:
                protocol.log(f"wake word ({score:.2f})")
                self.wake.reset()
                return

    def listen(self, start_timeout: float):
        """Record until a pause after speech. None if nobody started talking in time."""
        self.vad.reset_states()
        audio, first, last, quiet, t = [], None, None, 0.0, 0.0
        while True:
            frame = self.frames.get()
            if self.muted():  # the chime or any other sound from the speakers: don't hear it
                frame = np.zeros_like(frame)
            t += FRAME_S
            audio.append(frame)
            # Once you've started, quieter moments (trailing words, a breath) still count as speech: no cut-offs mid-sentence.
            bar = self.cfg["voiceThreshold"] * (1 if first is None else 0.6)
            if self.vad.predict(frame, frame_size=640) >= bar:
                first = len(audio) - 1 if first is None else first
                last, quiet = len(audio) - 1, 0.0
            elif first is not None:
                quiet += FRAME_S
            if first is not None and quiet * 1000 >= self.cfg["endSilenceMs"]:
                return self._clip(audio, first, last, t)
            if first is None and t >= start_timeout:
                return None
            if t >= self.cfg["maxListenSeconds"]:
                protocol.log("kept listening until the time limit (a noisy room, or voiceThreshold too low?)")
                return self._clip(audio, first, last, t) if first is not None else None

    @staticmethod
    def _clip(audio, first, last, heard_for):
        """Only the speech plus a little margin: a smaller upload and a faster transcript."""
        clip = np.concatenate(audio[max(0, first - 5):last + 8])
        protocol.log(f"recorded {heard_for:.1f} s, sending {len(clip) / RATE:.1f} s")
        return clip

    def converse(self):
        first, follow_ups = True, 0
        while True:
            protocol.state("listening", followUp=not first)
            if first:
                self._greet()
            audio = self.listen(self.cfg["startTimeout"] if first else self.cfg["followUpSeconds"])
            if audio is None:
                if first:
                    self._chime(rising=False)
                return
            protocol.state("thinking")
            heard = self.speech.transcribe(audio)
            if not re.search(r"\w", heard or ""):
                if first:
                    self._chime(rising=False)
                return
            protocol.emit("heard", text=heard)
            protocol.log(f"heard: {heard}")
            stop = dismissal(heard)
            if self.music and self.music.active and (stop == "quiet" or re.fullmatch(r"\W*(?:stop|pause)\W*", heard, re.I)):
                heard = "pause"  # while music plays, these mean the music
            elif stop:
                protocol.log("dismissed")
                self._chime(rising=False)
                return
            said, ended = self.local_answer(heard), bool(stop)
            if said is None:
                said = self.answer(heard, follow_up=not first)
                ended = ended or getattr(self.brain, "ended", False)
            protocol.log(f"said: {said}" if said or not ended else "ignored: not meant for the mirror")
            self._log_usage(heard)
            if ended:
                return
            if not self.cfg["followUpSeconds"] or (self.music and self.music.active):  # music would be heard as questions
                return
            follow_ups += 1
            if self.cfg["maxFollowUps"] and follow_ups > self.cfg["maxFollowUps"]:
                protocol.log("follow-up limit reached")
                return
            self.drain()  # whatever the mic caught while the speakers were talking
            first = False

    def local_answer(self, heard: str):
        """Commands, the time and the date are answered here: no Claude, and a saved phrase when it was said before."""
        if not self.router:
            return None
        said = self.router.handle(heard)
        if said is None:
            return None
        protocol.log(f"handled locally: {heard!r}")
        protocol.emit("reply", text=said)
        protocol.state("speaking")
        try:
            for pcm in self.speech.speak(said, cache=True):
                self.speaker.open(TTS_RATE)
                self.speaker.write(pcm)
        finally:
            self.speaker.finish()
        return said

    def _log_usage(self, heard: str):
        """One line per question: what Claude and ElevenLabs were asked to do (also appended to data/voice-usage.jsonl)."""
        try:
            c, v = self.brain.take_usage(), self.speech.take_usage()
        except (AttributeError, TypeError):  # a stand-in without counters
            return
        protocol.log(f"usage: claude {c['calls']} calls, in {c['input']} (+{c['cached']} cached, {c['written']} cache-written), "
                     f"out {c['output']}, web searches {c['searches']} | voice {v['chars']} chars"
                     f"{' (+%d saved phrases, free)' % v['cached_phrases'] if v.get('cached_phrases') else ''}"
                     f" | speech-to-text {v['stt_seconds']} s{' | handled locally' if not c['calls'] else ''}")
        try:
            with open(USAGE_LOG, "a", encoding="utf-8") as f:
                f.write(json.dumps({"at": datetime.now().isoformat(timespec="seconds"), "claude": c, "elevenlabs": v}) + "\n")
        except OSError:
            pass

    def answer(self, heard: str, follow_up: bool = False) -> str:
        """Claude writes, the voice speaks each sentence as soon as it's complete."""
        sentences: queue.Queue = queue.Queue()
        failed = []

        def voice():
            prev, talking = "", False
            while (s := sentences.get()) is not None:
                if failed:
                    continue
                try:
                    for pcm in self.speech.speak(s, prev, cache=s in getattr(self.brain, "canned", ())):
                        if not talking:  # one playback for the whole reply: no gaps or clicks between sentences
                            self.speaker.open(TTS_RATE)
                            protocol.state("speaking")
                            talking = True
                        self.speaker.write(pcm)
                except SpeechError as e:
                    failed.append(e)
                prev = f"{prev} {s}".strip()

        worker = threading.Thread(target=voice, daemon=True)
        worker.start()
        try:
            said = self.brain.reply(heard, sentences.put, follow_up=follow_up)
            if said:
                protocol.emit("reply", text=said)
        finally:
            sentences.put(None)
            worker.join()
            self.speaker.finish()
        if failed:
            raise failed[0]
        return said

    # ---- mirror commands (stage 2): run by MMM-Control, the same checks as the phone page ----------------------
    @staticmethod
    def _mirror_command(name: str, args: dict):
        protocol.log(f"command: {name} {args}")
        r = protocol.request(name, args)
        return r["ok"], r["message"] or ("Done." if r["ok"] else "That didn't work.")

    @staticmethod
    def _mirror_status() -> str:
        r = protocol.request("_status", {}, timeout=3)
        return r["message"] if r["ok"] else ""

    # ---- greetings --------------------------------------------------------------------------------------------
    @staticmethod
    def _recording(text: str) -> bytes | None:
        """Your own recording of this greeting line (saved by hand, see config.js), as PCM at TTS_RATE; None if there
        isn't one. File name: first 16 hex digits of SHA-1 of the line (NFC)."""
        key = hashlib.sha1(unicodedata.normalize("NFC", text).encode("utf-8")).hexdigest()[:16]
        try:
            with wave.open(os.path.join(GREETINGS_DIR, f"{key}.wav"), "rb") as w:
                if w.getnchannels() != 1 or w.getsampwidth() != 2 or w.getframerate() != TTS_RATE:
                    protocol.log(f"greeting recording for '{text}' isn't 16-bit mono {TTS_RATE} Hz: using the voice")
                    return None
                return w.readframes(w.getnframes())
        except FileNotFoundError:
            return None
        except (OSError, wave.Error, EOFError) as e:
            protocol.log(f"couldn't read greeting recording for '{text}': {e}")
            return None

    def _greeting_voice(self, text: str) -> dict:
        es = bool(SPANISH.search(text))
        return {"cache": True, "model": self.cfg["greetingModel"], "language": "es" if es else "en",
                "voice_id": self.cfg["spanishVoiceId"] if es else None}

    def _prepare_greetings(self):
        """Fetch any greeting not saved yet, so the first wake-up answers at once."""
        for text in self.cfg["greetings"]:
            if self._recording(text) is not None:
                continue  # your recording is used instead
            try:
                for _ in self.speech.speak(text, **self._greeting_voice(text)):
                    pass
            except SpeechError as e:
                protocol.log(f"couldn't prepare greeting '{text}': {e}")

    def _pick_greeting(self) -> str:
        """A random line. Chances set on the phone page (Sound tab) are read each time, so a change works at once;
        lines without one split what's left evenly (same sum as greetingOdds in MMM-Control/lib/controller.js)."""
        lines = list(dict.fromkeys(self.cfg["greetings"]))
        try:
            with open(SETTINGS_FILE, encoding="utf-8") as f:
                odds = {o["text"]: max(0, float(o["percent"])) for o in json.load(f)["greetings"]["odds"] if o["text"] in lines}
        except FileNotFoundError:
            odds = {}
        except (OSError, ValueError, KeyError, TypeError) as e:
            if not isinstance(e, KeyError):  # KeyError: saved before this setting existed
                protocol.log(f"couldn't read the greeting chances: {e}")
            odds = {}
        autos = len(lines) - len(odds)
        share = max(0, 100 - sum(odds.values())) / autos if autos else 0
        weights = [odds.get(t, share) for t in lines]
        return random.choices(lines, weights)[0] if sum(weights) > 0 else random.choice(lines)

    def _greet(self):
        if self.cfg["greetings"]:
            text = self._pick_greeting()
            clip = self._recording(text)  # re-checked each time: a new recording works without a restart
            if clip:
                self.speaker.play(clip, TTS_RATE)
            else:
                self._say(text, rising=True, **self._greeting_voice(text))  # if it can't be said: the usual chime
            self.drain()  # the mic heard the greeting: drop it
        elif self.cfg["chimes"]:
            threading.Thread(target=self.speaker.play, args=(chime(TTS_RATE), TTS_RATE), daemon=True).start()

    # ---- small helpers ----------------------------------------------------------------------------------------
    def _chime(self, rising: bool):
        if self.cfg["chimes"]:
            self.speaker.play(chime(TTS_RATE, rising=rising), TTS_RATE)

    def _say(self, text: str, rising: bool = False, **voice):
        try:
            for i, pcm in enumerate(self.speech.speak(text, **voice)):
                if i == 0:
                    self.speaker.open(TTS_RATE)
                self.speaker.write(pcm)
            self.speaker.finish()
        except Exception as e:
            protocol.log(f"couldn't say '{text}': {e}")
            self._chime(rising=rising)

    def _sorry(self):
        try:
            self.speaker.finish(stop=True)
            for i, pcm in enumerate(self.speech.speak("Sorry, something went wrong. Please try again in a moment.")):
                if i == 0:
                    self.speaker.open(TTS_RATE)
                self.speaker.write(pcm)
            self.speaker.finish()
        except Exception:
            self._chime(rising=False)

    @staticmethod
    def _short(e: Exception) -> str:
        text = str(e)
        if "anthropic" in type(e).__module__:
            status = getattr(e, "status_code", None)
            text = {401: "Claude key rejected", 429: "Claude busy or out of credit", 402: "Claude out of credit"}.get(
                status, "couldn't reach Claude")
        return text[:80]
