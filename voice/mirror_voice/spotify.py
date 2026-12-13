"""Spotify through the mirror's own speaker.

The Pi runs raspotify (a "Spotify Connect" speaker named "Mirror", see scripts/setup-music.sh); this module tells it
what to play through the Spotify Web API. The one-time sign-in (`python -m mirror_voice.spotify login`) saves a
refresh token in data/spotify.json (owner-only, never committed). Needs a Spotify Premium account.
"""
import difflib
import json
import os
import re
import secrets
import threading
import time
import unicodedata
from base64 import urlsafe_b64encode
from hashlib import sha256
from urllib.parse import parse_qs, urlencode, urlparse

import requests

API = "https://api.spotify.com/v1"
ACCOUNTS = "https://accounts.spotify.com"
REDIRECT = "http://127.0.0.1:8888/callback"
SCOPES = "user-read-playback-state user-modify-playback-state user-read-currently-playing"
TOKEN_FILE = os.path.join(os.path.dirname(__file__), "..", "..", "data", "spotify.json")


class SpotifyError(Exception):
    """Carries a sentence that is fine to say out loud."""


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode()  # canción -> cancion, not cancin
    s = re.sub(r"\([^)]*\)|\[[^]]*\]", " ", s.lower().replace("&", " and "))
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]", "", s.replace("'", ""))).strip()


def similar(a: str, b: str) -> bool:
    """Is a heard title close enough to a search result's name to be what was asked for? (Both already norm()ed.)"""
    if not a or not b:
        return False
    if a == b or (len(a) >= 4 and a in b) or (len(b) >= 4 and b in a):
        return True
    return difflib.SequenceMatcher(None, a, b).ratio() >= 0.8


def pick(found: dict, query: str, artist: str | None = None):
    """From one search answer, choose what to play: (what it is, spoken name, {"context_uri"|"uris": ...}) or None.
    Spotify's search always returns *something*, so a result is only used when its name resembles what was said:
    a garbled request gets "I couldn't find that", not a random song."""
    items = lambda k: [x for x in ((found.get(k) or {}).get("items") or []) if x]
    q = norm(query)
    artists, tracks, albums, lists = items("artists"), items("tracks"), items("albums"), items("playlists")
    def track(t):
        # librespot 0.8 (raspotify) refuses a bare track ("context is not available"): play it inside its album instead
        album_uri = (t.get("album") or {}).get("uri")
        body = {"context_uri": album_uri, "offset": {"uri": t["uri"]}} if album_uri else {"uris": [t["uri"]]}
        return "track", f"{t['name']} by {t['artists'][0]['name']}", body
    album = lambda al: ("album", f"{al['name']} by {al['artists'][0]['name']}", {"context_uri": al["uri"]})
    if artist:  # "<song> by <artist>"
        a = norm(artist)
        by = lambda x: any(similar(a, norm(y.get("name"))) for y in x.get("artists", []))  # "Mike Towers" finds Myke Towers
        for t in tracks:
            if by(t) and similar(q, norm(t.get("name"))):
                return track(t)
        for al in albums:
            if by(al) and similar(q, norm(al.get("name"))):
                return album(al)
        return None
    for a in artists:
        if norm(a["name"]) == q:
            return "artist", a["name"], {"context_uri": a["uri"]}
    for t in tracks:
        if norm(t["name"]) == q:
            return track(t)
    for al in albums:
        if norm(al["name"]) == q:
            return album(al)
    if artists and (norm(artists[0]["name"]) in q or q in norm(artists[0]["name"])):
        return "artist", artists[0]["name"], {"context_uri": artists[0]["uri"]}
    for t in tracks:
        if similar(q, norm(t["name"])):
            return track(t)
    for al in albums:
        if similar(q, norm(al["name"])):
            return album(al)
    for pl in lists:  # a mood or genre ("chill") finds a playlist with that word in its name
        if similar(q, norm(pl["name"])):
            return "playlist", pl["name"], {"context_uri": pl["uri"]}
    for a in artists:
        if similar(q, norm(a["name"])):
            return "artist", a["name"], {"context_uri": a["uri"]}
    return None


class Spotify:
    def __init__(self, cfg: dict | None = None, log=print, token_file: str = TOKEN_FILE, session=None, on_state=None):
        cfg = cfg or {}
        self.log, self.token_file = log, token_file
        self.on_state = on_state  # called with what the now-playing card on the screen shows (see _publish)
        self._published = (None, 0.0)  # (what was last sent, when)
        self._fast_until = 0.0  # poll quickly until then (just after music was started)
        self.http = session or requests.Session()
        self.device_name = cfg.get("deviceName", "Mirror")
        self.lock = threading.Lock()
        self.auth = self._load()
        self.token, self.token_until = None, 0.0
        self.playing = False  # last known: refreshed every few seconds by watch()
        self.title = ""
        self.volume: int | None = None
        # The jack can serve one program at a time: while the mirror talks, the music is paused (raspotify then lets go
        # of the speaker), and whatever should start playing starts only after the spoken answer (finish_turn).
        self._hushed = False  # we paused the music for this chat: resume it afterwards
        self._after = None  # what to start once the answer has been spoken
        self.device_id: str | None = None

    # ---- sign-in ----------------------------------------------------------------------------------------------
    @property
    def ready(self) -> bool:
        return bool(self.auth.get("client_id") and self.auth.get("refresh_token"))

    def _load(self) -> dict:
        try:
            with open(self.token_file, encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return {}

    def _save(self):
        os.makedirs(os.path.dirname(self.token_file), exist_ok=True)
        tmp = self.token_file + ".tmp"
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(self.auth, f)
        os.replace(tmp, self.token_file)

    def _token(self) -> str:
        if not self.ready:
            raise SpotifyError("Spotify isn't set up yet.")
        if self.token and time.time() < self.token_until - 30:
            return self.token
        r = self.http.post(f"{ACCOUNTS}/api/token", timeout=10, data={
            "grant_type": "refresh_token", "refresh_token": self.auth["refresh_token"], "client_id": self.auth["client_id"]})
        if r.status_code != 200:
            raise SpotifyError("Spotify needs to be signed in again.")
        j = r.json()
        self.token, self.token_until = j["access_token"], time.time() + int(j.get("expires_in", 3600))
        if j.get("refresh_token") and j["refresh_token"] != self.auth["refresh_token"]:
            self.auth["refresh_token"] = j["refresh_token"]
            self._save()
        return self.token

    def _call(self, method: str, path: str, *, params=None, body=None, retry=True):
        with self.lock:
            tok = self._token()
        try:
            r = self.http.request(method, f"{API}{path}", params=params, json=body, timeout=10,
                                  headers={"Authorization": f"Bearer {tok}"})
        except requests.RequestException:
            raise SpotifyError("I couldn't reach Spotify.") from None
        if r.status_code == 429 and retry:
            time.sleep(min(int(r.headers.get("Retry-After", 1)), 3))
            return self._call(method, path, params=params, body=body, retry=False)
        if r.status_code == 401 and retry:
            self.token = None
            return self._call(method, path, params=params, body=body, retry=False)
        if r.status_code >= 400:
            reason = ""
            try:
                reason = (r.json().get("error") or {}).get("reason", "")
            except ValueError:
                pass
            self.log(f"spotify {method} {path}: {r.status_code} {reason}")
            if reason == "PREMIUM_REQUIRED" or (r.status_code == 403 and "premium" in r.text.lower()):
                raise SpotifyError("Spotify Premium is needed for that.")
            if r.status_code == 404:
                self.device_id = None
            if r.status_code == 404 and reason == "NO_ACTIVE_DEVICE":
                raise SpotifyError("The mirror's speaker isn't ready in Spotify. Open the Spotify app and pick Mirror once.")
            if r.status_code == 429:
                raise SpotifyError("Spotify is busy, try again in a moment.")
            raise SpotifyError("Spotify wouldn't do that.")
        try:
            return r.json() if r.content else {}
        except ValueError:  # a success with a non-JSON body (seen from /me/player/pause) must not stop the assistant
            return {}

    # ---- state ------------------------------------------------------------------------------------------------
    def refresh(self):
        """Update playing / title / volume from Spotify (about once every few seconds)."""
        s = self._call("GET", "/me/player")
        item = s.get("item") or {}
        dev = s.get("device") or {}
        self.playing = bool(s.get("is_playing")) and dev.get("name") == self.device_name
        self.title = f"{item['name']} by {item['artists'][0]['name']}" if item.get("artists") else item.get("name", "")
        if dev.get("name") == self.device_name and dev.get("volume_percent") is not None:
            self.volume = dev["volume_percent"]
        self._publish(item, s.get("progress_ms") or 0)

    def _publish(self, item: dict, progress: int):
        """Tell the screen what to show: the card appears while music plays here (or is paused only while the mirror
        talks), and goes away when it's paused or stopped. Sent when something changes, and every 30 s as a heartbeat."""
        if not self.on_state:
            return
        images = (item.get("album") or {}).get("images") or []
        art = next((i["url"] for i in reversed(images) if (i.get("width") or 0) >= 200), images[0]["url"] if images else None)
        state = {"visible": bool((self.playing or self._hushed) and item.get("name")), "playing": self.playing,
                 "title": item.get("name", ""), "artist": ", ".join(a["name"] for a in item.get("artists") or []),
                 "art": art, "duration": item.get("duration_ms") or 0, "progress": progress}
        last, at = self._published
        now = time.monotonic()
        same = last and all(last[k] == state[k] for k in ("visible", "playing", "title", "art")) \
            and abs(last["progress"] + (now - at) * 1000 * last["playing"] - progress) < 2500
        if not same or now - at > 30:
            self._published = (state, now)
            self.on_state(state)

    def watch(self, every: float = 5.0):
        """Keep `playing` fresh in the background: the microphone logic needs it."""
        def loop():
            while True:
                try:
                    if self.ready:
                        self.refresh()
                except SpotifyError:
                    pass
                except Exception as e:  # noqa: BLE001 (never let this thread die)
                    self.log(f"spotify watch: {e}")
                time.sleep(1.5 if time.monotonic() < self._fast_until else every)
        threading.Thread(target=loop, daemon=True).start()

    def status_line(self) -> str:
        if not self.ready:
            return ""
        return f"music {'playing ' + self.title if self.playing and self.title else 'playing' if self.playing else 'not playing'}" \
               + (f", music volume {self.volume}%" if self.volume is not None else "")

    # ---- commands (each returns a sentence to say) ---------------------------------------------------------------
    def _device(self) -> str:
        if self.device_id:  # cached: one fewer round trip per command; forgotten if Spotify stops knowing it
            return self.device_id
        devices = self._call("GET", "/me/player/devices").get("devices") or []
        for d in devices:
            if d.get("name") == self.device_name:
                self.device_id = d["id"]
                return d["id"]
        raise SpotifyError("I can't see the mirror's speaker in Spotify. Open the Spotify app once and pick Mirror.")

    def play(self, query: str, artist: str | None = None, kind: str | None = None) -> str:
        q = f"track:{query} artist:{artist}" if artist else query
        types = {"artist": "artist", "track": "track", "album": "album", "playlist": "playlist"}.get(kind or "", "artist,track,album,playlist")
        found = self._call("GET", "/search", params={"q": q, "type": types, "limit": 5})
        got = pick(found, query, artist)
        if not got and artist:  # the exact "track: artist:" search can be too strict
            got = pick(self._call("GET", "/search", params={"q": f"{query} {artist}", "type": "track,album", "limit": 5}), query, artist)
        if not got:
            return f"I couldn't find {query}{' by ' + artist if artist else ''} on Spotify."
        _, name, body = got
        self._device()  # fail now (and say why) if the Mirror speaker isn't visible in Spotify
        self._hushed = False
        self._after = lambda: self._start(body)
        self.title = name
        return f"Playing {name}."

    def _start(self, body: dict | None = None):
        """Make the Mirror speaker the active Spotify player (taking over from the phone), then play."""
        dev = self._device()
        self._call("PUT", "/me/player", body={"device_ids": [dev], "play": False})
        time.sleep(0.4)
        self._call("PUT", "/me/player/play", params={"device_id": dev}, body=body)
        self.playing = True
        self._fast_until = time.monotonic() + 10  # show the card within a couple of seconds

    def pause(self) -> str:
        was_hushed, self._hushed, self._after = self._hushed, False, None
        if was_hushed:  # already paused by the wake word: pausing again fails ("Nothing is playing."); just don't resume
            return "Paused."
        try:
            self._call("PUT", "/me/player/pause", params={"device_id": self._device()})
        except SpotifyError:
            if not self.playing:
                return "Nothing is playing."
            raise
        self.playing = False
        self._fast_until = time.monotonic() + 10  # hide the card within a couple of seconds
        return "Paused."

    def resume(self) -> str:
        self._device()
        self._hushed = False
        self._after = lambda: self._start(None)
        return "Playing."

    def skip(self, back: bool = False) -> str:
        self._device()
        self._hushed = False
        self._after = lambda: self._skip(back)
        return "Going back." if back else "Skipping."

    def _skip(self, back: bool):
        dev = self._device()
        self._call("POST", f"/me/player/{'previous' if back else 'next'}", params={"device_id": dev})
        # The wake word paused the music, and the Mirror speaker (librespot) keeps a paused player paused when it moves
        # to the next song: "Skipping." used to leave silence. So press play too; when it was already playing, Spotify
        # may refuse that ("restriction violated"), which is fine.
        time.sleep(0.4)
        try:
            self._call("PUT", "/me/player/play", params={"device_id": dev})
        except SpotifyError as e:
            self.log(f"spotify: play after skipping: {e}")
        self.playing = True
        self._fast_until = time.monotonic() + 10

    def set_volume(self, percent: int) -> str:
        percent = max(0, min(100, int(percent)))
        self._call("PUT", "/me/player/volume", params={"volume_percent": percent, "device_id": self._device()})
        self.volume = percent
        return f"Music volume {percent} percent."

    def change_volume(self, delta: int) -> str:
        if self.volume is None:
            self.refresh()
        return self.set_volume((self.volume if self.volume is not None else 50) + delta)

    @property
    def active(self) -> bool:
        """Music is playing, or was paused only while we talk (it carries on afterwards), or is about to start."""
        return self.playing or self._hushed or self._after is not None

    def now_playing(self) -> str:
        self.refresh()
        return f"This is {self.title}." if (self.playing or self._hushed) and self.title else "Nothing is playing."

    # ---- quieter while the assistant listens ------------------------------------------------------------------------
    def hush(self):
        """Wake word heard: pause the music so the microphone and the mirror's voice have the speaker to themselves."""
        if not self.playing or not self.ready:
            return
        try:
            self._call("PUT", "/me/player/pause", params={"device_id": self._device()})
            self._hushed, self.playing = True, False
            self._fast_until = 0.0
        except SpotifyError:
            pass

    def finish_turn(self):
        """The chat is over and the answer has been spoken: start what was asked for, or carry on where the music was."""
        after, self._after = self._after, None
        if after is None and self._hushed:
            after = lambda: self._start(None)
        self._hushed = False
        if after is None:
            return None
        try:
            after()
        except SpotifyError as e:
            self.log(f"spotify: couldn't start the music ({e})")
            return f"Sorry, I couldn't start the music. {e}"
        except Exception as e:  # noqa: BLE001
            self.log(f"spotify: couldn't start the music ({type(e).__name__}: {e})")
            return "Sorry, I couldn't start the music."
        return None

    # ---- tools for Claude (anything beyond the simple spoken commands) ---------------------------------------
    TOOLS = [
        {"name": "play_music", "description": "Play music on the mirror's speaker through Spotify. Give the artist, song, album or playlist "
         "to search for; for a mood or genre ('chill jazz', 'workout') search for a playlist. Only when someone asks for music.",
         "strict": True, "input_schema": {"type": "object", "additionalProperties": False, "required": ["query", "artist", "kind"], "properties": {
             "query": {"type": "string", "description": "what to search for: a name, a song title, or a mood/genre"},
             "artist": {"type": ["string", "null"], "description": "the artist, only when query is a song or album title by them; else null"},
             "kind": {"type": "string", "enum": ["any", "artist", "track", "album", "playlist"]}}}},
        {"name": "control_music", "description": "Control Spotify music that is playing on the mirror.", "strict": True,
         "input_schema": {"type": "object", "additionalProperties": False, "required": ["action", "percent"], "properties": {
             "action": {"type": "string", "enum": ["pause", "resume", "next", "previous", "volume", "now_playing"]},
             "percent": {"type": ["integer", "null"], "description": "0-100 for action=volume (music volume only), else null"}}}},
    ]

    def run_tool(self, name: str, a: dict):
        try:
            if name == "play_music":
                k = a.get("kind")
                return True, self.play(str(a.get("query") or ""), a.get("artist") or None, None if k in (None, "any") else k)
            act = a.get("action")
            if act == "volume" and isinstance(a.get("percent"), int):
                return True, self.set_volume(a["percent"])
            return True, {"pause": self.pause, "resume": self.resume, "next": self.skip,
                          "previous": lambda: self.skip(True), "now_playing": self.now_playing}[act]()
        except SpotifyError as e:
            return False, str(e)
        except KeyError:
            return False, "I can't do that with the music."


# ---- one-time sign-in: python -m mirror_voice.spotify login ----------------------------------------------------------
def login(client_id: str, pasted_url: str | None = None, verifier: str | None = None, out=print, ask=input,
          token_file: str = TOKEN_FILE) -> bool:
    verifier = verifier or secrets.token_urlsafe(64)
    challenge = urlsafe_b64encode(sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    state = secrets.token_urlsafe(8)
    url = f"{ACCOUNTS}/authorize?" + urlencode({"client_id": client_id, "response_type": "code", "redirect_uri": REDIRECT,
                                                 "scope": SCOPES, "code_challenge_method": "S256", "code_challenge": challenge, "state": state})
    out("\n1. Open this link in a browser on your computer or phone and press Agree:\n\n" + url + "\n")
    out("2. The next page will say it can't be reached. That's expected. Copy the whole address from the browser's address bar.\n")
    pasted = pasted_url or ask("3. Paste that address here and press Enter: ").strip()
    q = parse_qs(urlparse(pasted).query)
    if q.get("state", [""])[0] != state or "code" not in q:
        out("That address doesn't look right (it should contain 'code='). Run the sign-in again and copy the address after pressing Agree.")
        return False
    r = requests.post(f"{ACCOUNTS}/api/token", timeout=15, data={
        "grant_type": "authorization_code", "code": q["code"][0], "redirect_uri": REDIRECT, "client_id": client_id,
        "code_verifier": verifier})
    if r.status_code != 200:
        out("Spotify didn't accept that (it may have expired). Run the sign-in again.")
        return False
    sp = Spotify(token_file=token_file)
    sp.auth = {"client_id": client_id, "refresh_token": r.json()["refresh_token"]}
    sp._save()
    out("Signed in to Spotify.")
    return True


if __name__ == "__main__":
    import sys
    if sys.argv[1:2] == ["login"]:
        # The Client ID is not a secret (this sign-in uses PKCE, no client secret), so it is shown while pasting:
        # a hidden prompt made a bad paste impossible to spot.
        cid = os.environ.get("SPOTIFY_CLIENT_ID") or input("Paste the Client ID from your Spotify app's Settings: ")
        cid = cid.strip().lower()
        if not re.fullmatch(r"[0-9a-f]{32}", cid):
            print("That isn't a Client ID: it should be 32 letters and numbers (0-9, a-f). Copy the Client ID, "
                  "not the Client secret, and run this again.")
            sys.exit(1)
        sys.exit(0 if login(cid) else 1)
    print("usage: python -m mirror_voice.spotify login")
