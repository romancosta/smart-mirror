"""Turn Claude's streamed text into speakable sentences."""
import re

_MD = re.compile(r"(\*\*|__|`+|^#+\s*|^\s*[-*•]\s+|\[(?P<label>[^\]]+)\]\([^)]+\))", re.M)
_END = re.compile(r"[.!?…](?:[\"')\]]*)\s+|\n+")


def clean_for_speech(text: str) -> str:
    """Strip markdown and other things a voice shouldn't read out."""
    text = _MD.sub(lambda m: m.group("label") or "", text)
    text = re.sub(r"https?://\S+", "", text)
    text = re.sub(r"[ \t]+", " ", text)
    return text.strip()


class SentenceSplitter:
    """Feed text deltas; get back whole sentences as soon as they're complete.

    Short fragments ("Sure.") are held back and joined with the next sentence so the voice
    doesn't pause awkwardly between tiny pieces; `min_chars` sets how short is too short.
    """

    def __init__(self, min_chars: int = 25):
        self.min_chars = min_chars
        self.buf = ""

    def feed(self, delta: str) -> list[str]:
        self.buf += delta
        out = []
        start = 0
        for m in _END.finditer(self.buf):
            piece = self.buf[start:m.end()]
            if len(piece.strip()) < self.min_chars and "\n" not in m.group(0):
                continue  # too short: keep it and look for the next boundary
            spoken = clean_for_speech(piece)
            if spoken:
                out.append(spoken)
            start = m.end()
        self.buf = self.buf[start:]
        return out

    def flush(self) -> list[str]:
        rest, self.buf = clean_for_speech(self.buf), ""
        return [rest] if rest else []
