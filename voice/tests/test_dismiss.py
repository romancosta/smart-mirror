import unittest

from mirror_voice.dismiss import dismissal


class DismissTest(unittest.TestCase):
    def check(self, want, *phrases):
        for t in phrases:
            with self.subTest(t):
                self.assertEqual(dismissal(t), want)

    def test_silence(self):
        self.check("quiet", "Be quiet.", "Hey Mirror, be quiet please", "Okay, hush.", "I didn't say anything. Be quiet.")

    def test_firm_dismissals_count_in_any_clause(self):
        self.check("leave", "Leave me alone.", "Go away", "Stop listening", "I wasn\u2019t talking to you.", "We're not talking to you, sorry.")

    def test_soft_dismissals_count_alone(self):
        self.check("leave", "Never mind.", "No, never mind", "Stop.", "Stop it, stop", "No thanks", "That's all, thanks.")
        self.check(None, "Never mind, what time is it?", "No thanks. What's the weather?")

    def test_requests(self):
        self.check(None, "", "No.", "Make it quieter", "Stop the music", "Stop showing the news", "Cancel my alarm", "Play Quiet Storm")


if __name__ == "__main__":
    unittest.main()
