"""The conversation with Claude: streamed, so the first sentence can be spoken while the rest is still being written."""
import json
import re
import time
from datetime import datetime
from zoneinfo import ZoneInfo

import anthropic

from .local import speakable
from .text import SentenceSplitter

FALLBACK_BETA = "server-side-fallback-2026-07-01"

SYSTEM = """You are the voice of a smart mirror in a home in {location}. You hear people through a microphone and \
everything you write is read aloud by a natural-sounding voice.

How to answer:
- Talk like a friendly person in the room: warm and conversational. A quick natural acknowledgement ("Sure", \
"Got it", "Sounds good") is fine when it fits.
- Keep it short and direct: get to the answer right away and answer just what was asked, usually in a sentence or \
two. Leave out extra examples, background, tips and offers to help further unless someone asks for them. If they \
ask for more detail, give it, still briefly.
- Plain spoken words only: no markdown, lists, headings, emoji, links or symbols. Say numbers, times, prices and \
units the way a person would ("seventy-eight degrees", "about two thirty", "a hundred eighty-two dollars").
- What you receive is a speech-recognition transcript and can contain mistakes or cut-off words. Go with the most \
likely meaning; if you really can't tell, ask one short question.
- Answer in the language you were spoken to in. Requests can mix languages (a Spanish song title in an English \
sentence): answer in the main language and keep names as they are.
- If you look something up, give the answer, not the sources.
{extra}"""

COMMANDS = """
You can also control the mirror with your tools: the screen, brightness, stock tickers, news, the team and fantasy panels, QR codes, sound and animations. People talk loosely ("turn the brightness down a bit", "show me Nvidia", "open my fantasy league", "kill the screen"): work out what they mean and call the right tool. Each request comes with the mirror's current state; use it for relative changes ("a bit" or "a smidge" is about ten points, "a lot" about twenty-five) and to skip changes that are already done. Only do what was asked. After a change, confirm it in a few words ("Done, brightness is at sixty."). If a tool reports a problem, say it simply. Never claim you changed something your tools can't do.
"""

BACKGROUND = """
The microphone also picks up speech that isn't meant for you: the wake word can trigger by mistake, and messages marked "no wake word" are simply whatever was heard after your last answer. Call stop_listening, and write nothing, when:
- the speech isn't addressed to you: TV, radio, commentary, or people talking to each other. Mentioning a team, stock or song you know doesn't make it a request.
- someone wants you to stop or go away, in any words or language.
Anything that could reasonably be a request to you, even if short or oddly transcribed, deserves an answer. Be stricter with "no wake word": answer only what clearly continues the conversation or asks you for something.
"""
STOP_TOOL = {"name": "stop_listening", "description": "End the conversation silently and wait for the wake word again.",
             "input_schema": {"type": "object", "properties": {}, "additionalProperties": False}}


class Brain:
    def __init__(self, cfg: dict, api_key: str, log, tools=None, run_tool=None, status=None, client=None):
        self.cfg = cfg
        self.log = log
        self.client = client or anthropic.Anthropic(api_key=api_key, max_retries=1, timeout=30)
        self.tz = ZoneInfo(cfg.get("timezone") or "UTC")
        background = cfg.get("ignoreBackground", True)
        extra = (COMMANDS if tools and run_tool else "") + (BACKGROUND if background else "") + cfg.get("extraInstructions", "")
        self.system = SYSTEM.format(location=cfg.get("location") or "an unknown city", extra=extra)
        self.tools = [{**t, "eager_input_streaming": True} for t in (tools or [])]
        self.names = {t["name"] for t in self.tools}
        self.status = status
        self.usage = self._blank_usage()
        self.canned: set = set()  # lines the mirror itself wrote (command results): safe to save as audio and replay
        if cfg.get("webSearch", True):
            loc = {"type": "approximate", "timezone": cfg.get("timezone") or "UTC"}
            if cfg.get("location"):
                loc["city"] = cfg["location"]
            self.tools.append({"type": "web_search_20260318", "name": "web_search", "max_uses": 2, "user_location": loc})
        if background:
            self.tools.append(STOP_TOOL)
        self.run_tool = run_tool
        self.ended = False  # the last reply ended the conversation
        self.history: list = []
        self.last = 0.0

    def _fresh_history(self):
        """Keep context for follow-ups, but start over after a quiet spell or a long chat (never trim: append-only)."""
        idle = time.monotonic() - self.last > self.cfg.get("memoryMinutes", 5) * 60
        if idle or len(self.history) > self.cfg.get("maxHistoryMessages", 40):
            self.history = []

    @staticmethod
    def _blank_usage() -> dict:
        return {"calls": 0, "input": 0, "cached": 0, "written": 0, "output": 0, "searches": 0, "models": {}}

    def _count(self, msg):
        """Adds one model call to the totals, and to the model that answered (a fallback is billed at its own rates)."""
        u = getattr(msg, "usage", None)
        if u is None:
            return
        n = lambda v: v if isinstance(v, int) else 0
        got = {"calls": 1, "input": n(getattr(u, "input_tokens", 0)), "cached": n(getattr(u, "cache_read_input_tokens", 0)),
               "written": n(getattr(u, "cache_creation_input_tokens", 0)), "output": n(getattr(u, "output_tokens", 0)),
               "searches": n(getattr(getattr(u, "server_tool_use", None), "web_search_requests", 0))}
        got["written_1h"] = n(getattr(getattr(u, "cache_creation", None), "ephemeral_1h_input_tokens", 0))
        model = getattr(msg, "model", None)
        per = self.usage["models"].setdefault(model if isinstance(model, str) else self.cfg.get("model", "claude-sonnet-5-5"), {})
        for k, v in got.items():
            if k != "written_1h":
                self.usage[k] += v
            per[k] = per.get(k, 0) + v

    def take_usage(self) -> dict:
        """Claude usage since the last call (every model call of the turn added up), then start over."""
        u, self.usage = self.usage, self._blank_usage()
        return u

    def reply(self, heard: str, on_sentence, follow_up: bool = False) -> str:
        """Ask Claude; on_sentence(text) is called for each finished sentence. Returns everything that was said.
        Sets `ended` when the conversation is over."""
        self._fresh_history()
        self.ended = False
        now = datetime.now(self.tz).strftime("%A, %B %-d, %Y, %-I:%M %p")
        mirror = ""
        if self.status:
            try:
                mirror = f" [Mirror now: {self.status()}]"
            except Exception as e:  # state is a nice-to-have: answer anyway
                self.log(f"mirror status unavailable: {e}")
        messages = self.history + [{"role": "user", "content": f"[{now}]{mirror}{' [no wake word]' if follow_up else ''} {heard}"}]
        spoken = []

        def say(sentences):
            for s in sentences:
                spoken.append(s)
                on_sentence(s)

        for _ in range(6):  # model turns: text, tool calls, and the answer after them
            splitter = SentenceSplitter()
            kwargs = dict(model=self.cfg.get("model", "claude-sonnet-5-5"), max_tokens=8000, system=self.system,
                          messages=messages, output_config={"effort": self.cfg.get("effort", "low")},
                          betas=[FALLBACK_BETA], fallbacks="default", cache_control={"type": "ephemeral"})
            if self.tools:
                kwargs["tools"] = self.tools
            with self.client.beta.messages.stream(**kwargs) as stream:
                for delta in stream.text_stream:
                    say(splitter.feed(delta))
                msg = stream.get_final_message()
            self._count(msg)
            say(splitter.flush())
            messages.append({"role": "assistant", "content": msg.content})
            if msg.stop_reason == "pause_turn":
                continue
            uses = [b for b in msg.content if b.type == "tool_use"]
            if msg.stop_reason == "tool_use" and any(b.name == STOP_TOOL["name"] for b in uses):
                self.ended = True
                uses = [b for b in uses if b.name != STOP_TOOL["name"]]
                if not uses:  # leave it out of the history
                    return " ".join(spoken)
                messages[-1]["content"] = [b for b in msg.content if getattr(b, "name", None) != STOP_TOOL["name"]]
            if msg.stop_reason == "tool_use" and uses and self.run_tool:  # (max_tokens / refusal: never run a cut-off call)
                results = [self._tool_result(b) for b in uses]
                messages.append({"role": "user", "content": results})
                multi = not self.ended and re.search(r"\b(and|then|also|after that)\b", heard.lower())  # maybe more steps to come
                if self.cfg.get("localConfirm", True) and not multi and not any(r.get("is_error") for r in results):
                    # Everything worked: say what the mirror reported instead of paying for another model call
                    line = " ".join(speakable(r["content"]) for r in results) if not spoken else ""
                    if line:
                        self.canned.add(line)
                        say([line])
                    messages.append({"role": "assistant", "content": [{"type": "text", "text": line or " ".join(spoken) or "Done."}]})
                    break
                continue
            if msg.stop_reason == "refusal" and not spoken:
                say(["Sorry, I can't help with that one."])
            break
        self.history = messages
        self.last = time.monotonic()
        return " ".join(spoken)

    def _tool_result(self, block) -> dict:
        if block.name not in self.names or not isinstance(block.input, dict):
            return {"type": "tool_result", "tool_use_id": block.id, "is_error": True,
                    "content": json.dumps({"INVALID_JSON": json.dumps(block.input, default=str)})}
        try:
            ok, text = self.run_tool(block.name, block.input)
        except Exception as e:  # a broken command must not end the conversation
            self.log(f"tool {block.name} failed: {e}")
            ok, text = False, "That didn't work."
        return {"type": "tool_result", "tool_use_id": block.id, "content": text if isinstance(text, str) else json.dumps(text),
                "is_error": not ok}
