import contextlib
import io
import json
import threading
import time
import unittest

from mirror_voice import protocol


class ProtocolTest(unittest.TestCase):
    def test_request_waits_for_matching_result(self):
        out = io.StringIO()

        def answer():
            for _ in range(100):
                lines = out.getvalue().splitlines()
                if lines:
                    msg = json.loads(lines[0])
                    protocol._on_result({"event": "result", "id": msg["id"], "ok": True, "message": "Screen off."})
                    return
                time.sleep(0.01)

        threading.Thread(target=answer).start()
        with contextlib.redirect_stdout(out):
            r = protocol.request("set_screen_power", {"on": False}, timeout=2)
        self.assertEqual(r, {"ok": True, "message": "Screen off."})
        self.assertEqual(json.loads(out.getvalue())["name"], "set_screen_power")

    def test_request_times_out(self):
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertFalse(protocol.request("x", {}, timeout=0.05)["ok"])

    def test_load_keys(self):
        import tempfile, os
        with tempfile.NamedTemporaryFile("w", delete=False) as f:
            f.write("# c\nANTHROPIC_API_KEY=abc\nELEVENLABS_API_KEY='def'\n")
        self.assertEqual(protocol.load_keys(f.name), {"ANTHROPIC_API_KEY": "abc", "ELEVENLABS_API_KEY": "def"})
        os.unlink(f.name)


if __name__ == "__main__":
    unittest.main()
