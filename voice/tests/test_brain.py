import unittest
from types import SimpleNamespace as NS

from mirror_voice.brain import Brain


class FakeStream:
    def __init__(self, deltas, msg): self.deltas, self.msg = deltas, msg
    def __enter__(self): return self
    def __exit__(self, *a): return False
    @property
    def text_stream(self): return iter(self.deltas)
    def get_final_message(self): return self.msg


class FakeClient:
    def __init__(self, turns):
        self.turns, self.calls = list(turns), []
        self.beta = NS(messages=NS(stream=self.stream))

    def stream(self, **kw):
        self.calls.append({**kw, "messages": list(kw["messages"])})
        deltas, msg = self.turns.pop(0)
        return FakeStream(deltas, msg)


def text_msg(stop="end_turn", content=None):
    return NS(stop_reason=stop, content=content or [NS(type="text", text="...")])


CFG = {"timezone": "America/New_York", "location": "Hollywood", "webSearch": False, "ignoreBackground": False}


class BrainTest(unittest.TestCase):
    def test_streams_sentences_and_keeps_history(self):
        c = FakeClient([(["It's sev", "enty-eight degrees out. ", "Sunny all afternoon."], text_msg())])
        b = Brain(CFG, "k", print, client=c)
        got = []
        said = b.reply("weather?", got.append)
        self.assertEqual(got, ["It's seventy-eight degrees out.", "Sunny all afternoon."])
        self.assertEqual(said, "It's seventy-eight degrees out. Sunny all afternoon.")
        call = c.calls[0]
        self.assertEqual(call["model"], "claude-sonnet-5-5")
        self.assertEqual(call["output_config"], {"effort": "low"})
        self.assertEqual(call["fallbacks"], "default")
        self.assertNotIn("tools", call)
        self.assertTrue(call["messages"][0]["content"].endswith("] weather?"))
        self.assertEqual(len(b.history), 2)

    def test_tool_ok_needs_no_second_model_call(self):
        use = NS(type="tool_use", id="t1", name="screen", input={"power": "off"})
        c = FakeClient([([], text_msg("tool_use", [use]))])
        ran = []
        b = Brain(CFG, "k", print, tools=[{"name": "screen"}], run_tool=lambda n, a: (ran.append((n, a)) or True, "Screen off."), client=c)
        got = []
        said = b.reply("turn off the screen", got.append)
        self.assertEqual(ran, [("screen", {"power": "off"})])
        self.assertEqual(got, ["Screen off."])  # the mirror's own result, spoken without another request
        self.assertEqual(len(c.calls), 1)
        self.assertEqual(said, "Screen off.")
        self.assertEqual([m["role"] for m in b.history], ["user", "assistant", "user", "assistant"])

    def test_two_part_request_goes_back_to_claude(self):
        use = NS(type="tool_use", id="t1", name="screen", input={})
        c = FakeClient([([], text_msg("tool_use", [use])), (["Done, both."], text_msg())])
        b = Brain(CFG, "k", print, tools=[{"name": "screen"}], run_tool=lambda n, a: (True, "Screen off."), client=c)
        b.reply("turn off the screen and show the Heat", lambda s: None)
        self.assertEqual(len(c.calls), 2)

    def test_tool_ok_after_claude_spoke_adds_nothing(self):
        use = NS(type="tool_use", id="t1", name="screen", input={})
        c = FakeClient([(["Okay, turning the screen off."], text_msg("tool_use", [use]))])
        b = Brain(CFG, "k", print, tools=[{"name": "screen"}], run_tool=lambda n, a: (True, "Screen off."), client=c)
        got = []
        b.reply("turn off the screen", got.append)
        self.assertEqual(got, ["Okay, turning the screen off."])
        self.assertEqual(len(c.calls), 1)

    def test_tool_error_goes_back_to_claude(self):
        use = NS(type="tool_use", id="t1", name="screen", input={})
        c = FakeClient([([], text_msg("tool_use", [use])), (["That didn't work."], text_msg())])
        b = Brain(CFG, "k", print, tools=[{"name": "screen"}], run_tool=lambda n, a: (False, "No such team."), client=c)
        got = []
        b.reply("x", got.append)
        result = c.calls[1]["messages"][-1]["content"][0]
        self.assertEqual((result["tool_use_id"], result["content"], result["is_error"]), ("t1", "No such team.", True))
        self.assertEqual(got, ["That didn't work."])

    def test_stop_listening_is_silent_and_forgotten(self):
        stop = NS(type="tool_use", id="t1", name="stop_listening", input={})
        c = FakeClient([([], text_msg("tool_use", [stop])), (["Hi."], text_msg())])
        b = Brain({**CFG, "ignoreBackground": True}, "k", print, client=c)
        got = []
        self.assertEqual(b.reply("a line from the TV", got.append, follow_up=True), "")
        self.assertEqual((got, b.ended, b.history), ([], True, []))
        self.assertIn("[no wake word] a line", c.calls[0]["messages"][0]["content"])
        b.reply("hello", got.append)
        self.assertFalse(b.ended)

    def test_command_then_stop_does_both(self):
        use = NS(type="tool_use", id="t1", name="screen", input={})
        stop = NS(type="tool_use", id="t2", name="stop_listening", input={})
        c = FakeClient([([], text_msg("tool_use", [use, stop]))])
        b = Brain({**CFG, "ignoreBackground": True}, "k", print, tools=[{"name": "screen"}],
                  run_tool=lambda n, a: (True, "Screen off."), client=c)
        self.assertEqual(b.reply("screen off, then stop", lambda s: None), "Screen off.")
        self.assertTrue(b.ended)
        self.assertEqual(b.history[1]["content"], [use])  # every tool call kept in the history has its result

    def test_refusal_says_something(self):
        c = FakeClient([([], text_msg("refusal"))])
        got = []
        Brain(CFG, "k", print, client=c).reply("x", got.append)
        self.assertEqual(got, ["Sorry, I can't help with that one."])

    def test_web_search_tool_added(self):
        b = Brain({**CFG, "webSearch": True}, "k", print, client=FakeClient([]))
        self.assertEqual(b.tools[0]["type"], "web_search_20260318")
        self.assertEqual(b.tools[0]["user_location"]["city"], "Hollywood")


if __name__ == "__main__":
    unittest.main()


class UsageTest(unittest.TestCase):
    def test_usage_adds_up_all_calls(self):
        u = NS(input_tokens=100, cache_read_input_tokens=900, cache_creation_input_tokens=0, output_tokens=20,
               server_tool_use=NS(web_search_requests=1))
        m = text_msg(); m.usage = u
        c = FakeClient([(["Hi."], m), (["Again."], m)])
        b = Brain(CFG, "k", print, client=c)
        b.reply("a", lambda s: None)
        b.reply("b", lambda s: None)
        got = b.take_usage()
        self.assertEqual((got["calls"], got["input"], got["cached"], got["output"], got["searches"]), (2, 200, 1800, 40, 2))
        self.assertEqual(got["models"]["claude-sonnet-5-5"]["cached"], 1800)  # no model on the reply: the configured one
        self.assertEqual(b.take_usage()["calls"], 0)


    def test_usage_split_by_answering_model(self):
        u = NS(input_tokens=10, cache_read_input_tokens=0, cache_creation_input_tokens=50, output_tokens=5,
               cache_creation=NS(ephemeral_1h_input_tokens=0))
        a, f = text_msg(), text_msg()
        a.usage, f.usage, a.model, f.model = u, u, "claude-sonnet-5-5", "claude-opus-5-5"
        b = Brain(CFG, "k", print, client=FakeClient([(["Hi."], a), (["Hi."], f)]))
        b.reply("a", lambda s: None)
        b.reply("b", lambda s: None)
        got = b.take_usage()
        self.assertEqual(set(got["models"]), {"claude-sonnet-5-5", "claude-opus-5-5"})
        self.assertEqual(got["models"]["claude-opus-5-5"], {"calls": 1, "input": 10, "cached": 0, "written": 50, "output": 5, "searches": 0, "written_1h": 0})
        self.assertEqual(got["written"], 100)


class CommandsTest(unittest.TestCase):
    def test_status_and_command_prompt(self):
        c = FakeClient([(["Done."], text_msg())])
        b = Brain(CFG, "k", print, tools=[{"name": "set_brightness"}], run_tool=lambda n, a: (True, "ok"),
                  status=lambda: "brightness 70%", client=c)
        b.reply("down a bit", lambda s: None)
        self.assertIn("] [Mirror now: brightness 70%] down a bit", c.calls[0]["messages"][0]["content"])
        self.assertIn("control the mirror", c.calls[0]["system"])
        self.assertTrue(c.calls[0]["tools"][0]["eager_input_streaming"])

    def test_unknown_tool_is_not_run(self):
        use = NS(type="tool_use", id="t9", name="run_shell", input={"cmd": "reboot"})
        c = FakeClient([([], text_msg("tool_use", [use])), (["I can't do that."], text_msg())])
        ran = []
        b = Brain(CFG, "k", print, tools=[{"name": "set_brightness"}], run_tool=lambda n, a: ran.append(n), client=c)
        b.reply("reboot", lambda s: None)
        self.assertEqual(ran, [])
        self.assertTrue(c.calls[1]["messages"][-1]["content"][0]["is_error"])

    def test_no_tools_no_command_prompt(self):
        c = FakeClient([(["Hi."], text_msg())])
        Brain(CFG, "k", print, client=c).reply("hi", lambda s: None)
        self.assertNotIn("control the mirror", c.calls[0]["system"])
