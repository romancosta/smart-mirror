import unittest

from mirror_voice.text import SentenceSplitter, clean_for_speech


class SplitterTest(unittest.TestCase):
    def run_stream(self, text, step=3, **kw):
        s = SentenceSplitter(**kw)
        out = []
        for i in range(0, len(text), step):
            out += s.feed(text[i:i + step])
        return out + s.flush()

    def test_splits_streamed_sentences(self):
        text = "It's sunny and 78 degrees right now. Expect a light breeze this afternoon! Anything else?"
        self.assertEqual(self.run_stream(text), [
            "It's sunny and 78 degrees right now.",
            "Expect a light breeze this afternoon!",
            "Anything else?",
        ])

    def test_joins_short_fragments(self):
        self.assertEqual(self.run_stream("Sure. The screen brightness is now at thirty percent."),
                         ["Sure. The screen brightness is now at thirty percent."])

    def test_decimals_do_not_split(self):
        self.assertEqual(self.run_stream("NVIDIA is at 182.45 dollars today, up 1.2 percent."),
                         ["NVIDIA is at 182.45 dollars today, up 1.2 percent."])

    def test_markdown_is_removed(self):
        self.assertEqual(clean_for_speech("**Bold** and `code` and [a link](https://x.y) https://z.com"),
                         "Bold and code and a link")
        self.assertEqual(clean_for_speech("- first item"), "first item")


if __name__ == "__main__":
    unittest.main()
