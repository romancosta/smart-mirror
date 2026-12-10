import unittest

from mirror_voice.local import LocalRouter
from mirror_voice.spotify import Spotify, SpotifyError, norm, pick

SEARCH = {
    "artists": {"items": [{"name": "Radiohead", "uri": "spotify:artist:r"}, None]},
    "tracks": {"items": [{"name": "Creep", "uri": "spotify:track:c", "artists": [{"name": "Radiohead"}]},
                         {"name": "Creep - Acoustic", "uri": "spotify:track:c2", "artists": [{"name": "Other"}]}]},
    "albums": {"items": [{"name": "OK Computer", "uri": "spotify:album:o", "artists": [{"name": "Radiohead"}]}]},
    "playlists": {"items": [None, {"name": "Chill Vibes", "uri": "spotify:playlist:p"}]},
}


class PickTest(unittest.TestCase):
    def test_artist_track_album(self):
        self.assertEqual(pick(SEARCH, "radiohead")[2], {"context_uri": "spotify:artist:r"})
        self.assertEqual(pick(SEARCH, "creep")[2], {"uris": ["spotify:track:c"]})
        self.assertEqual(pick(SEARCH, "ok computer")[2], {"context_uri": "spotify:album:o"})

    def test_by_artist(self):
        got = pick(SEARCH, "creep", "radiohead")
        self.assertEqual((got[1], got[2]), ("Creep by Radiohead", {"uris": ["spotify:track:c"]}))
        self.assertIsNone(pick(SEARCH, "creep", "nobody"))

    def test_fallbacks(self):
        self.assertEqual(pick(SEARCH, "chill")[0], "track")
        self.assertEqual(pick({"playlists": SEARCH["playlists"]}, "chill")[1], "Chill Vibes")
        self.assertIsNone(pick({}, "x"))

    def test_norm(self):
        self.assertEqual(norm("Don't Stop (Remastered) & Go!"), "dont stop and go")


class FakeSpotify:
    def __init__(self): self.calls = []
    def __getattr__(self, name):
        def f(*a):
            self.calls.append((name, *a))
            if name == "play" and a[0] == "boom":
                raise SpotifyError("I couldn't reach Spotify.")
            return f"{name} ok"
        return f
    def play(self, q, artist=None, kind=None):
        self.calls.append(("play", q, artist))
        if q == "boom":
            raise SpotifyError("I couldn't reach Spotify.")
        return "Playing it."


def router():
    m = FakeSpotify()
    tools = [{"name": "play_animation", "input_schema": {}}]
    return LocalRouter(tools, lambda n, a: (True, "ok"), music=m), m


class MusicRulesTest(unittest.TestCase):
    def ask(self, text):
        r, m = router()
        return r.handle(text), m.calls

    def test_play(self):
        self.assertEqual(self.ask("Hey mirror, play Radiohead")[1], [("play", "radiohead", None)])
        self.assertEqual(self.ask("play Creep by Radiohead on Spotify")[1], [("play", "creep", "radiohead")])
        self.assertEqual(self.ask("play some music by Adele")[1], [("play", "adele", None)])
        self.assertEqual(self.ask("play something by the Beatles")[1], [("play", "beatles", None)])

    def test_not_music(self):
        self.assertEqual(self.ask("play an animation")[1], [])
        self.assertIsNone(self.ask("play a song")[0])
        self.assertIsNone(self.ask("play the Heat game")[0])

    def test_controls(self):
        self.assertEqual(self.ask("pause the music")[1], [("pause",)])
        self.assertEqual(self.ask("play music")[1], [("resume",)])
        self.assertEqual(self.ask("skip")[1], [("skip",)])
        self.assertEqual(self.ask("play the previous song")[1], [("skip", True)])
        self.assertEqual(self.ask("what song is this")[1], [("now_playing",)])
        self.assertEqual(self.ask("turn the music down a bit")[1], [("change_volume", -10)])
        self.assertEqual(self.ask("music volume to thirty")[1], [("set_volume", 30)])

    def test_error_is_spoken(self):
        self.assertEqual(self.ask("play boom")[0], "I couldn't reach Spotify.")


class FakeHttp:
    def __init__(self, answers): self.answers, self.sent = answers, []
    def request(self, method, url, **kw):
        self.sent.append((method, url.split("/v1")[1], kw.get("params"), kw.get("json")))
        return self.answers.pop(0)
    def post(self, url, **kw):
        return Resp(200, {"access_token": "t", "expires_in": 3600})


class Resp:
    def __init__(self, code, body=None): self.status_code, self.body, self.content, self.text, self.headers = code, body or {}, b"x", "", {}
    def json(self): return self.body


class ClientTest(unittest.TestCase):
    def client(self, answers):
        import os, tempfile, json
        path = os.path.join(tempfile.mkdtemp(), "s.json")
        json.dump({"client_id": "c" * 32, "refresh_token": "r"}, open(path, "w"))
        http = FakeHttp(answers)
        return Spotify({}, lambda *_: None, token_file=path, session=http), http

    def test_play_artist_on_mirror(self):
        sp, http = self.client([Resp(200, {"artists": SEARCH["artists"]}),
                                Resp(200, {"devices": [{"name": "Mirror", "id": "dev1"}]}), Resp(204)])
        self.assertEqual(sp.play("radiohead"), "Playing Radiohead.")
        self.assertEqual(http.sent[-1], ("PUT", "/me/player/play", {"device_id": "dev1"}, {"context_uri": "spotify:artist:r"}))
        self.assertTrue(sp.playing)

    def test_no_device_is_explained(self):
        sp, _ = self.client([Resp(200, {"artists": SEARCH["artists"]}), Resp(200, {"devices": []})])
        ok, msg = sp.run_tool("play_music", {"query": "radiohead", "artist": None, "kind": "any"})
        self.assertFalse(ok)
        self.assertIn("pick Mirror", msg)

    def test_duck_and_restore(self):
        sp, http = self.client([Resp(200, {"devices": [{"name": "Mirror", "id": "d"}]}), Resp(204), Resp(204)])
        sp.playing, sp.volume = True, 70
        sp.duck()
        self.assertEqual(http.sent[1][2]["volume_percent"], 20)
        sp.unduck()
        self.assertEqual(http.sent[2][2]["volume_percent"], 70)

    def test_unduck_before_duck_leaves_volume_alone(self):
        sp, http = self.client([])
        sp.playing, sp.volume = True, 70
        sp.unduck()  # a chat that ended before the slow duck call ran
        sp._want_duck = False  # what unduck() sets; a late duck() thread must then do nothing
        self.assertEqual(http.sent, [])
        self.assertIsNone(sp._ducked_from)


class MicWithMusicTest(unittest.TestCase):
    def test_music_does_not_deafen_the_mic(self):
        from unittest import mock
        from tests.test_assistant import make
        a = make()
        a.music = type("M", (), {"playing": True})()
        with mock.patch("mirror_voice.assistant.playback_active", return_value=True):
            self.assertFalse(a.muted())
            a.music.playing = False
            self.assertTrue(a.muted())
            a.music.playing = True
            a.speaker.busy = True
            self.assertTrue(a.muted())


if __name__ == "__main__":
    unittest.main()
