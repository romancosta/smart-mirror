import unittest

from mirror_voice.local import LocalRouter, normalize, words_to_number

TOOLS = [{"name": n, "input_schema": {"type": "object", "properties": {}}} for n in
         ("set_screen_power", "set_brightness", "set_volume", "set_qr_code", "set_news", "show_fantasy", "play_animation",
                    "show_sketch_wheel", "spin_sketch_wheel")]
TOOLS.append({"name": "show_team", "input_schema": {"type": "object", "properties": {
    "team": {"type": "string", "enum": ["Heat", "Canes", "Dolphins"]}}}})
STATUS = "brightness 60%; volume 40%; stocks NVDA; news on; expanded panel Heat; remote QR hidden"


class FakeNow:
    def __init__(self, h, m): self.h, self.m = h, m
    def __call__(self):
        from datetime import datetime
        return datetime(2026, 12, 9, self.h, self.m)


def router(status=STATUS, now=None):
    calls = []

    def run(name, args):
        calls.append((name, args))
        return True, f"ran {name}"
    return LocalRouter(TOOLS, run, status=lambda: status, now=now or FakeNow(20, 45)), calls


class LocalTest(unittest.TestCase):
    def ask(self, text, **kw):
        r, calls = router(**kw)
        return r.handle(text), calls

    def test_screen(self):
        self.assertEqual(self.ask("Turn the screen off.")[1], [("set_screen_power", {"on": False})])
        self.assertEqual(self.ask("hey mirror, please turn on the display")[1], [("set_screen_power", {"on": True})])

    def test_brightness(self):
        self.assertEqual(self.ask("Set brightness to fifty")[1], [("set_brightness", {"percent": 50})])
        self.assertEqual(self.ask("brightness 80%")[1], [("set_brightness", {"percent": 80})])
        self.assertEqual(self.ask("turn the brightness up a bit")[1], [("set_brightness", {"percent": 70})])
        self.assertEqual(self.ask("make it dimmer")[1], [("set_brightness", {"percent": 45})])
        self.assertEqual(self.ask("dim the screen a lot")[1], [("set_brightness", {"percent": 35})])

    def test_relative_needs_status(self):
        self.assertIsNone(self.ask("brightness up", status="")[0])  # no current level: ask Claude

    def test_volume(self):
        self.assertEqual(self.ask("volume to 30")[1], [("set_volume", {"percent": 30})])
        self.assertEqual(self.ask("louder")[1], [("set_volume", {"percent": 55})])

    def test_qr_news_fantasy_animation(self):
        self.assertEqual(self.ask("show the guest wi-fi code")[1], [("set_qr_code", {"which": "guest_wifi", "show": True})])
        self.assertEqual(self.ask("hide the remote code")[1], [("set_qr_code", {"which": "remote", "show": False})])
        self.assertEqual(self.ask("turn the news off")[1], [("set_news", {"on": False})])
        self.assertEqual(self.ask("show me the news")[1], [("set_news", {"on": True})])
        self.assertEqual(self.ask("open my fantasy")[1], [("show_fantasy", {"show": True})])
        self.assertEqual(self.ask("close fantasy basketball")[1], [("show_fantasy", {"show": False})])
        self.assertEqual(self.ask("play an animation")[1], [("play_animation", {"name": "random"})])

    def test_sketch_wheel(self):
        for said in ("Spin the wheel!", "hey mirror spin it again", "spin the Tim Robinson wheel", "give the wheel a spin",
                     "spin the I Think You Should Leave wheel", "pick a sketch", "spin"):
            self.assertEqual(self.ask(said)[1], [("spin_sketch_wheel", {})], said)
        self.assertEqual(self.ask("bring up the sketch wheel")[1], [("show_sketch_wheel", {"show": True})])
        self.assertEqual(self.ask("close the wheel")[1], [("show_sketch_wheel", {"show": False})])
        self.assertEqual(self.ask("spin the wheel")[0], "ran spin_sketch_wheel")

    def test_teams(self):
        self.assertEqual(self.ask("show the Heat")[1], [("show_team", {"team": "Heat", "show": True})])
        self.assertEqual(self.ask("pull up the Miami Dolphins game")[1], [("show_team", {"team": "Dolphins", "show": True})])
        self.assertEqual(self.ask("show me the canes")[1], [("show_team", {"team": "Canes", "show": True})])
        self.assertEqual(self.ask("open the Miami Heat")[1], [("show_team", {"team": "Heat", "show": True})])
        self.assertIsNone(self.ask("show Miami")[0])  # fits several teams: not ours to guess
        self.assertIsNone(self.ask("show me nvidia")[0])

    def test_close_what_is_open(self):
        self.assertEqual(self.ask("close the panel")[1], [("show_team", {"team": "Heat", "show": False})])
        self.assertEqual(self.ask("close it", status="brightness 60%; expanded panel none")[0], "Nothing is open.")

    def test_speakable_and_full_names(self):
        from mirror_voice.local import speakable
        self.assertEqual(speakable("Fantasy matchup on the mirror for 60 s."), "Fantasy matchup on the mirror for 60 seconds.")
        self.assertEqual(speakable("QR code hidden (or you turn it back on)."), "QR code hidden.")
        self.assertEqual(speakable("Volume 40%."), "Volume 40 percent.")

    def test_time_and_date(self):
        self.assertEqual(self.ask("What time is it?")[0], "It's 8:45 PM.")
        r, _ = router(now=FakeNow(9, 0))
        self.assertEqual(r.handle("what's the time"), "It's 9 AM.")
        self.assertEqual(self.ask("What's the date today?")[0], "Today is Wednesday, December 9th.")
        self.assertEqual(self.ask("what's the brightness")[0], "The brightness is 60 percent.")

    def test_everything_else_goes_to_claude(self):
        for q in ["what's the weather", "tell me a joke", "turn the screen off and play some music",
                  "what's the capital of France", "show me a picture of a heat wave", "explain the Pythagorean theorem"]:
            self.assertIsNone(self.ask(q)[0], q)

    def test_numbers(self):
        self.assertEqual([words_to_number(s) for s in ("fifty", "sixty five", "a hundred", "7", "twelve", "twenty ten")],
                         [50, 65, 100, 7, 12, None])
        self.assertEqual(normalize("Hey Mirror, can you turn it UP a bit, please?"), "turn it up a bit")

    def test_missing_tools_are_not_matched(self):
        r = LocalRouter([TOOLS[0]], lambda n, a: (True, "x"), status=None, now=FakeNow(1, 5))
        self.assertIsNone(r.handle("brightness to 50"))
        self.assertEqual(r.handle("what time is it"), "It's 1:05 AM.")


if __name__ == "__main__":
    unittest.main()
