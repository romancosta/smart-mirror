import unittest
from unittest import mock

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
        self.assertEqual(pick(SEARCH, "chill")[0], "playlist")  # a mood finds a playlist, never an unrelated song
        self.assertEqual(pick({"playlists": SEARCH["playlists"]}, "chill")[1], "Chill Vibes")
        self.assertIsNone(pick({}, "x"))

    def test_a_garbled_request_finds_nothing_rather_than_something_else(self):
        found = {"tracks": {"items": [{"name": "Fundamenta tenet mundi II", "uri": "spotify:track:f", "artists": [{"name": "Michael Praetorius"}]},
                                      {"name": "La promesa", "uri": "spotify:track:p", "artists": [{"name": "Melendi"}]}]}}
        self.assertIsNone(pick(found, "la funda", "michael"))  # right artist, wrong song
        self.assertIsNone(pick(found, "la poom"))
        self.assertEqual(pick(found, "la promesa")[1], "La promesa by Melendi")
        self.assertEqual(pick(found, "la promesa", "melendi")[1], "La promesa by Melendi")

    def test_spanish_names_heard_in_english(self):
        found = {"tracks": {"items": [{"name": "LA FUNDA", "uri": "spotify:track:f", "artists": [{"name": "Myke Towers"}]},
                                      {"name": "Corazón", "uri": "spotify:track:c", "artists": [{"name": "Maluma"}]}]}}
        self.assertEqual(pick(found, "La Funda", "Mike Towers")[1], "LA FUNDA by Myke Towers")
        self.assertEqual(pick(found, "corazon", "maluma")[1], "Corazón by Maluma")

    def test_a_track_plays_inside_its_album(self):
        found = {"tracks": {"items": [{"name": "Creep", "uri": "spotify:track:c", "album": {"uri": "spotify:album:pablo"},
                                       "artists": [{"name": "Radiohead"}]}]}}
        self.assertEqual(pick(found, "creep")[2], {"context_uri": "spotify:album:pablo", "offset": {"uri": "spotify:track:c"}})

    def test_norm(self):
        self.assertEqual(norm("Don't Stop (Remastered) & Go!"), "dont stop and go")
        self.assertEqual(norm("Canción Bonita"), "cancion bonita")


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
        self.assertIsNotNone(sp._after)

    def test_no_device_is_explained(self):
        sp, _ = self.client([Resp(200, {"artists": SEARCH["artists"]}), Resp(200, {"devices": []})])
        ok, msg = sp.run_tool("play_music", {"query": "radiohead", "artist": None, "kind": "any"})
        self.assertFalse(ok)
        self.assertIn("pick Mirror", msg)

    def test_hush_then_resume_after_the_answer(self):
        sp, http = self.client([Resp(200, {"devices": [{"name": "Mirror", "id": "d"}]}), Resp(204),
                                Resp(204), Resp(204)])
        sp.playing = True
        sp.hush()
        self.assertEqual(http.sent[1][:2], ("PUT", "/me/player/pause"))
        self.assertFalse(sp.playing)
        self.assertTrue(sp.active)
        with mock.patch("time.sleep"):
            sp.finish_turn()
        self.assertEqual(http.sent[-1][:2], ("PUT", "/me/player/play"))
        self.assertTrue(sp.playing)
        self.assertTrue(sp.active)

    def test_skip_while_hushed_plays_the_next_song(self):
        # "Hey Mirror" pauses the music; "skip" must not leave the next song paused (librespot keeps the pause)
        sp, http = self.client([Resp(200, {"devices": [{"name": "Mirror", "id": "d"}]}), Resp(204), Resp(204), Resp(204)])
        sp.playing = True
        sp.hush()
        self.assertEqual(sp.skip(), "Skipping.")
        self.assertEqual(len(http.sent), 2)  # nothing skipped while the mirror is still talking
        with mock.patch("time.sleep"):
            self.assertIsNone(sp.finish_turn())
        self.assertEqual([x[:3] for x in http.sent[2:]], [("POST", "/me/player/next", {"device_id": "d"}),
                                                          ("PUT", "/me/player/play", {"device_id": "d"})])
        self.assertIsNone(http.sent[-1][3])  # resume where it is (the new song), no context
        self.assertTrue(sp.playing)

    def test_previous_also_resumes(self):
        sp, http = self.client([Resp(200, {"devices": [{"name": "Mirror", "id": "d"}]}), Resp(204), Resp(204), Resp(204)])
        sp.playing = True
        sp.hush()
        sp.skip(True)
        with mock.patch("time.sleep"):
            sp.finish_turn()
        self.assertEqual([x[1] for x in http.sent[2:]], ["/me/player/previous", "/me/player/play"])

    def test_play_refused_after_skip_is_not_an_error(self):
        # if the player was already playing, Spotify can answer the extra play with 403 "restriction violated"
        sp, http = self.client([Resp(200, {"devices": [{"name": "Mirror", "id": "d"}]}), Resp(204),
                                Resp(403, {"error": {"reason": "UNKNOWN"}})])
        sp.skip()
        with mock.patch("time.sleep"):
            self.assertIsNone(sp.finish_turn())  # nothing apologised for: the skip itself worked
        self.assertTrue(sp.playing)

    def test_a_reply_that_is_not_json_is_fine(self):
        class Text(Resp):
            def json(self): raise ValueError("not json")
        sp, http = self.client([Resp(200, {"devices": [{"name": "Mirror", "id": "d"}]}), Text(200)])
        sp.playing = True
        sp.hush()  # used to raise JSONDecodeError and stop the assistant
        self.assertFalse(sp.playing)

    def test_new_music_waits_for_the_answer(self):
        sp, http = self.client([Resp(200, {"artists": SEARCH["artists"]}),
                                Resp(200, {"devices": [{"name": "Mirror", "id": "dev1"}]}), Resp(204), Resp(204)])
        sp._hushed = True  # music was paused for this chat
        self.assertEqual(sp.play("radiohead"), "Playing Radiohead.")
        self.assertNotIn("/me/player/play", [x[1] for x in http.sent])  # nothing started while the mirror is still talking
        with mock.patch("time.sleep"):
            sp.finish_turn()
        self.assertEqual([x[:2] for x in http.sent[-2:]], [("PUT", "/me/player"), ("PUT", "/me/player/play")])
        self.assertEqual(http.sent[-1][3], {"context_uri": "spotify:artist:r"})

    def test_pause_cancels_resume(self):
        sp, http = self.client([Resp(200, {"devices": [{"name": "Mirror", "id": "d"}]}), Resp(204)])
        sp.playing = True
        sp.hush()
        self.assertEqual(sp.pause(), "Paused.")  # "Hey Mirror, pause": already paused by the wake word
        sp.finish_turn()
        self.assertEqual(len(http.sent), 2)  # devices, pause (hush): no second pause, nothing resumed
        self.assertFalse(sp.active)


ITEM = {"name": "Creep", "artists": [{"name": "Radiohead"}], "duration_ms": 238000,
        "album": {"images": [{"url": "big", "width": 640}, {"url": "mid", "width": 300}, {"url": "tiny", "width": 64}]}}


class CardTest(unittest.TestCase):
    def setUp(self):
        self.sent = []
        self.sp = Spotify({}, lambda *_: None, token_file="/nonexistent", on_state=self.sent.append)

    def test_card_shows_while_playing_and_hides_when_paused(self):
        self.sp.playing = True
        self.sp._publish(ITEM, 5000)
        self.assertEqual(self.sent[-1], {"visible": True, "playing": True, "title": "Creep", "artist": "Radiohead",
                                         "art": "mid", "duration": 238000, "progress": 5000})
        self.sp.playing = False
        self.sp._publish(ITEM, 5000)
        self.assertFalse(self.sent[-1]["visible"])

    def test_card_stays_while_music_is_paused_only_for_the_chat(self):
        self.sp.playing, self.sp._hushed = False, True
        self.sp._publish(ITEM, 9000)
        self.assertTrue(self.sent[-1]["visible"])

    def test_steady_playback_is_not_resent(self):
        self.sp.playing = True
        self.sp._publish(ITEM, 5000)
        self.sp._publish(ITEM, 5100)  # about what the clock predicts
        self.assertEqual(len(self.sent), 1)
        self.sp._publish(ITEM, 90000)  # the user skipped ahead
        self.assertEqual(len(self.sent), 2)

    def test_nothing_playing(self):
        self.sp._publish({}, 0)
        self.assertFalse(self.sent[-1]["visible"])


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
