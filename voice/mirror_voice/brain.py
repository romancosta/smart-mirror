"""The conversation with Claude: streamed, so the first sentence can be spoken while the rest is still being written."""
import json
import time
from datetime import datetime
from zoneinfo import ZoneInfo

import anthropic

from .text import SentenceSplitter

FALLBACK_BETA = "server-side-fallback-2026-07-01"

SYSTEM = """You are the voice of a smart mirror in a home in {location}. You hear people through a microphone and \
everything you write is read aloud by a natural-sounding voice.

How to answer:
- Talk like a helpful person in the room: warm, relaxed, to the point. One to three short sentences unless someone \
asks for more detail.
- Plain spoken words only: no markdown, lists, headings, emoji, links or symbols. Say numbers, times, prices and \
units the way a person would ("seventy-eight degrees", "about two thirty", "a hundred eighty-two dollars").
- What you receive is a speech-recognition transcript and can contain mistakes or cut-off words. Go with the most \
likely meaning; if you really can't tell, ask one short question.
- If you look something up, give the answer, not the sources.
{extra}"""


class Brain:
    def __init__(self, cfg: dict, api_key: str, log, tools=None, run_tool=None, client=None):
        self.cfg = cfg
        self.log = log
        self.client = client or anthropic.Anthropic(api_key=api_key, max_retries=1, timeout=30)
        self.tz = ZoneInfo(cfg.get("timezone") or "UTC")
        self.system = SYSTEM.format(location=cfg.get("location") or "an unknown city", extra=cfg.get("extraInstructions", ""))
        self.tools = list(tools or [])
        if cfg.get("webSearch", True):
            loc = {"type": "approximate", "timezone": cfg.get("timezone") or "UTC"}
            if cfg.get("location"):
                loc["city"] = cfg["location"]
            self.tools.append({"type": "web_search_20260318", "name": "web_search", "max_uses": 2, "user_location": loc})
        self.run_tool = run_tool
        self.history: list = []
        self.last = 0.0

    def _fresh_history(self):
        """Keep context for follow-ups, but start over after a quiet spell or a long chat (never trim: append-only)."""
        idle = time.monotonic() - self.last > self.cfg.get("memoryMinutes", 5) * 60
        if idle or len(self.history) > self.cfg.get("maxHistoryMessages", 40):
            self.history = []

    def reply(self, heard: str, on_sentence) -> str:
        """Ask Claude; on_sentence(text) is called for each finished sentence. Returns everything that was said."""
        self._fresh_history()
        now = datetime.now(self.tz).strftime("%A, %B %-d, %Y, %-I:%M %p")
        messages = self.history + [{"role": "user", "content": f"[{now}] {heard}"}]
        spoken = []

        def say(sentences):
            for s in sentences:
                spoken.append(s)
                on_sentence(s)

        for _ in range(6):  # model turns: text, tool calls, and the answer after them
            splitter = SentenceSplitter()
            kwargs = dict(model=self.cfg.get("model", "claude-opus-5-5"), max_tokens=8000, system=self.system,
                          messages=messages, output_config={"effort": self.cfg.get("effort", "low")},
                          betas=[FALLBACK_BETA], fallbacks="default")
            if self.tools:
                kwargs["tools"] = self.tools
            with self.client.beta.messages.stream(**kwargs) as stream:
                for delta in stream.text_stream:
                    say(splitter.feed(delta))
                msg = stream.get_final_message()
            say(splitter.flush())
            messages.append({"role": "assistant", "content": msg.content})
            if msg.stop_reason == "pause_turn":
                continue
            uses = [b for b in msg.content if b.type == "tool_use"]
            if msg.stop_reason == "tool_use" and uses and self.run_tool:
                messages.append({"role": "user", "content": [self._tool_result(b) for b in uses]})
                continue
            if msg.stop_reason == "refusal" and not spoken:
                say(["Sorry, I can't help with that one."])
            break
        self.history = messages
        self.last = time.monotonic()
        return " ".join(spoken)

    def _tool_result(self, block) -> dict:
        try:
            ok, text = self.run_tool(block.name, block.input if isinstance(block.input, dict) else {})
        except Exception as e:  # a broken command must not end the conversation
            self.log(f"tool {block.name} failed: {e}")
            ok, text = False, "That didn't work."
        return {"type": "tool_result", "tool_use_id": block.id, "content": text if isinstance(text, str) else json.dumps(text),
                "is_error": not ok}
