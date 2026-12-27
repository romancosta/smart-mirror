"""Recognizes common dismissals locally. Other wordings are left to Claude (stop_listening in brain.py)."""
import re

_LEAD = re.compile(r"^(?:(?:hey|mirror|oh|ok|okay|please|just|now|can you|could you|will you|would you) )+")
_TRAIL = re.compile(r"(?: (?:please|now|already|mirror))+$")
_IGNORED = {"", "no", "thanks", "thank you"}

# Requests for silence, and other firm dismissals: these count in any clause
_QUIET = re.compile(r"(?:be |stay |keep )?(?:quiet|silent)|silence|hush|shush|shut (?:\w+ ){0,2}up")
_LEAVE = re.compile(r"leave (?:me|us) alone|go away|stop (?:talking|listening|answering|responding)(?: to (?:me|us))?|"
                    r"(?:im not|i am not|i wasnt|were not|we werent) talking to you|(?:i|we) didnt (?:say anything|ask you|call you)")
# Softer ones: only when nothing else was said
_DROP = re.compile(r"(?:no )?never ?mind|cancel|forget (?:about )?(?:it|that)|stop(?: it| that)?|nothing|no thanks?|"
                   r"no thank you|thats all|im (?:good|done|all set)")


def _clauses(text: str) -> list[str]:
    parts = re.split(r"[.!?,;:…—]+", re.sub(r"['’]", "", text.lower()))
    clean = (_TRAIL.sub("", _LEAD.sub("", " ".join(re.findall(r"\w+", p)))) for p in parts)
    return [c for c in clean if c not in _IGNORED]


def dismissal(text: str) -> str | None:
    """"quiet" for a request for silence, "leave" for any other dismissal, else None."""
    clauses = _clauses(text)
    if any(_QUIET.fullmatch(c) for c in clauses):
        return "quiet"
    if any(_LEAVE.fullmatch(c) for c in clauses) or (clauses and all(_DROP.fullmatch(c) for c in clauses)):
        return "leave"
    return None
