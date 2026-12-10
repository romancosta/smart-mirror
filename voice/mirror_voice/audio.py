"""Microphone in (arecord) and speaker out (aplay). Plain ALSA tools: nothing to compile on the Pi."""
import glob
import re
import subprocess
import threading
import time

import numpy as np

RATE = 16000  # mic sample rate the wake-word and voice-activity models expect
FRAME = 1280  # 80 ms of mic audio per read


def find_usb_mic(cards_text: str) -> str | None:
    """The first USB sound card in /proc/asound/cards, as an ALSA device name (with format conversion)."""
    for line in cards_text.splitlines():
        m = re.match(r"\s*\d+\s+\[(\S+)\s*\]:\s+USB-Audio", line)
        if m:
            return f"plughw:CARD={m.group(1)},DEV=0"
    return None


def resolve_mic(setting: str) -> str:
    if setting and setting != "auto":
        return setting
    try:
        with open("/proc/asound/cards", encoding="utf-8") as f:
            found = find_usb_mic(f.read())
    except OSError:
        found = None
    if not found:
        raise RuntimeError("no USB microphone found (is it plugged in?)")
    return found


def mic_control(scontrols_text: str) -> str | None:
    """The microphone volume control's name from `amixer scontrols` output (e.g. "Mic"), or None."""
    names = re.findall(r"Simple mixer control '([^']+)'", scontrols_text)
    for want in ("mic", "capture"):
        for n in names:
            if want in n.lower():
                return n
    return None


def set_mic_gain(device: str, percent: int) -> str:
    """Set the USB mic's capture volume (it can arrive at 0, which hears nothing). Returns a note for the log."""
    m = re.search(r"CARD=([^,]+)", device)
    card = m.group(1) if m else None
    if not card or not 0 < percent <= 100:
        return "mic volume left as is"
    try:
        out = subprocess.run(["amixer", "-c", card, "scontrols"], capture_output=True, text=True, timeout=5).stdout
        ctl = mic_control(out)
        if not ctl:
            return "mic has no volume control"
        subprocess.run(["amixer", "-c", card, "sset", ctl, f"{percent}%", "cap"], capture_output=True, timeout=5, check=True)
        return f"mic volume set to {percent}%"
    except (OSError, subprocess.SubprocessError) as e:
        return f"couldn't set mic volume ({e})"


def playback_active(card: str) -> bool:
    """True while anything (this assistant, a game sound, ...) is playing on the speakers' sound card."""
    for path in glob.glob(f"/proc/asound/{card}/pcm*p/sub*/status"):
        try:
            with open(path, encoding="utf-8") as f:
                if "RUNNING" in f.read():
                    return True
        except OSError:
            pass
    return False


class Mic:
    """Reads 80 ms frames of 16 kHz mono audio from arecord."""

    def __init__(self, device: str):
        self.device = device
        self.proc = None

    def open(self):
        self.proc = subprocess.Popen(
            ["arecord", "-q", "-D", self.device, "-f", "S16_LE", "-r", str(RATE), "-c", "1", "-t", "raw"],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=0)

    def read(self) -> np.ndarray:
        want = FRAME * 2
        buf = b""
        while len(buf) < want:
            chunk = self.proc.stdout.read(want - len(buf))
            if not chunk:
                err = (self.proc.stderr.read() or b"").decode(errors="replace").strip()
                raise RuntimeError(f"microphone stopped: {err or 'arecord exited'}")
            buf += chunk
        return np.frombuffer(buf, dtype=np.int16)

    def close(self):
        if self.proc:
            self.proc.kill()
            self.proc.wait()
            self.proc = None


class Speaker:
    """Plays raw 16-bit mono PCM through aplay. `busy` is true from open() until the audio has finished playing."""

    def __init__(self, device: str = "default"):
        self.device = device
        self.proc = None
        self.lock = threading.Lock()
        self.stopped_at = 0.0

    @property
    def busy(self) -> bool:
        return self.proc is not None

    def open(self, rate: int):
        with self.lock:
            if self.proc is None:
                self.proc = subprocess.Popen(
                    ["aplay", "-q", "-D", self.device, "-t", "raw", "-f", "S16_LE", "-r", str(rate), "-c", "1"],
                    stdin=subprocess.PIPE, stderr=subprocess.DEVNULL)

    def write(self, data: bytes):
        try:
            self.proc.stdin.write(data)
        except (BrokenPipeError, AttributeError):
            pass

    def finish(self, stop: bool = False):
        """Wait until everything written has played (or cut it off with stop=True)."""
        with self.lock:
            p, self.proc = self.proc, None
        if p is None:
            return
        if stop:
            p.kill()
        else:
            try:
                p.stdin.close()
            except BrokenPipeError:
                pass
        p.wait()
        self.stopped_at = time.monotonic()

    def play(self, pcm: bytes, rate: int):
        self.open(rate)
        self.write(pcm)
        self.finish()


def chime(rate: int = 24000, rising: bool = True, volume: float = 0.18) -> bytes:
    """A soft two-note chime: rising = 'I'm listening', falling = 'never mind'."""
    notes = (660, 990) if rising else (880, 587)
    parts = []
    for f in notes:
        t = np.arange(int(rate * 0.09)) / rate
        env = np.minimum(1, np.minimum(t / 0.01, (t[-1] - t) / 0.03))
        parts.append(np.sin(2 * np.pi * f * t) * env)
    wave = np.concatenate(parts) * volume
    return (wave * 32767).astype(np.int16).tobytes()
