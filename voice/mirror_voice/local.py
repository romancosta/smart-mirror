"""Requests the Pi can handle itself, with no Claude and no web search: mirror commands ("turn the screen off",
"brightness to fifty", "show the Heat", "open my fantasy") and the time or date.

Deliberately strict: a request has to match a whole-sentence pattern. Anything else (or anything ambiguous, like a
team name that fits two teams) returns None and goes to Claude as before.
"""
import re
from datetime import datetime
from zoneinfo import ZoneInfo

FILLER_START = re.compile(r"^(hey mirror |okay |ok |so |um |uh |please |can you |could you |would you |will you |"
                          r"i want you to |i need you to |go ahead and )+")
FILLER_END = re.compile(r"( please| for me| now| thanks| thank you| right now)+$")

ONES = {w: i for i, w in enumerate("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen "
                                   "fifteen sixteen seventeen eighteen nineteen".split())}
TENS = {w: 10 * i for i, w in enumerate("_ _ twenty thirty forty fifty sixty seventy eighty ninety".split()) if w != "_"}

SCREEN = r"(?:screen|display|mirror|monitor)"
ON_OFF = r"(?P<o>on|off)"
Q = r"(?: (?P<q>a bit|a little bit|a little|a smidge|a touch|slightly|a lot|much|way))?"
NUM = (r"(?P<n>\d+|(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|"
       r"sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|a hundred|one hundred|"
       r"hundred)(?: (?:one|two|three|four|five|six|seven|eight|nine))?)")
SHOWING = ("show", "display", "pull up", "bring up", "put up", "open", "expand")


# Team names in config.js are short ("Heat", "Canes"): the ways people also say them
KNOWN_ALIASES = {"heat": {"miami heat"}, "dolphins": {"miami dolphins", "fins"},
                 "canes": {"hurricanes", "miami hurricanes", "miami canes"}}


def normalize(text: str) -> str:
    t = text.lower().replace("’", "'")
    t = re.sub(r"(?<=\w)-(?=\w)", "", t)  # wi-fi -> wifi
    t = re.sub(r"[^a-z0-9% ']", " ", t).replace("'", "")
    t = re.sub(r"(\d+)\s*(?:percent|%)", r"\1", t)
    t = re.sub(r"\s+", " ", t).strip()
    t = FILLER_START.sub("", t)
    t = FILLER_END.sub("", t)
    return t.strip()


def words_to_number(s: str) -> int | None:
    if s.isdigit():
        return int(s)
    if s in ("a hundred", "one hundred", "hundred"):
        return 100
    parts = s.split()
    if len(parts) == 1 and parts[0] in ONES:
        return ONES[parts[0]]
    if parts and parts[0] in TENS and len(parts) <= 2:
        n = TENS[parts[0]]
        if len(parts) == 2:
            if parts[1] not in ONES or not 0 < ONES[parts[1]] < 10:
                return None
            n += ONES[parts[1]]
        return n
    return None


def speakable(text: str) -> str:
    """Controller messages are written for a screen: make them read well aloud."""
    t = re.sub(r"\s*\([^)]*\)", "", text)
    t = re.sub(r"(\d+) s\b", r"\1 seconds", t)
    t = re.sub(r"(\d+)\s*%", r"\1 percent", t)
    return re.sub(r"\s+", " ", t).strip()


def step(q: str | None) -> int:
    """How far "a bit" and "a lot" move a level: the same sizes the Claude prompt uses."""
    if not q:
        return 15
    return 25 if q in ("a lot", "much", "way") else 10


def ordinal(n: int) -> str:
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


class LocalRouter:
    def __init__(self, tools, run_tool, status=None, timezone: str = "UTC", now=None, music=None):
        self.music = music
        self.tools = {t["name"]: t for t in (tools or [])}
        self.run_tool, self.status = run_tool, status
        self.tz = ZoneInfo(timezone or "UTC")
        self.now = now or (lambda: datetime.now(self.tz))
        self.teams = self._team_aliases()
        c = re.compile
        has = lambda *names: all(n in self.tools for n in names)
        self.rules = []
        if has("set_screen_power"):
            self.rules += [
                (c(rf"(?:turn|switch|shut|put|power)(?: the)? {SCREEN}(?: back)? {ON_OFF}"), self._power),
                (c(rf"(?:turn|switch|power) {ON_OFF}(?: the)? {SCREEN}"), self._power),
                (c(rf"{SCREEN} {ON_OFF}"), self._power),
            ]
        if has("set_brightness"):
            B = rf"(?:the )?(?:{SCREEN} )?brightness"
            self.rules += [
                (c(rf"(?:set |make |put |turn )?{B} (?:to |at )?{NUM}"), self._brightness_abs),
                (c(r"(?:max|maximum|full) brightness"), lambda m: self._set("set_brightness", {"percent": 100})),
                (c(rf"(?:turn )?{B} (?P<d>up|down){Q}"), self._brightness_rel),
                (c(rf"(?:make|turn) (?:it|the {SCREEN}|{SCREEN}){Q} (?P<d>brighter|dimmer)"), self._brightness_rel),
                (c(rf"(?P<d>dim|brighten) (?:it|the {SCREEN}|{SCREEN}){Q}"), self._brightness_rel),
                (c(r"(?:a bit |a little |a lot )?(?P<d>brighter|dimmer)"), self._brightness_rel),
            ]
        if has("set_volume"):
            V = r"(?:the )?volume"
            self.rules += [
                (c(rf"(?:set |make |put |turn )?{V} (?:to |at )?{NUM}"), self._volume_abs),
                (c(rf"(?:turn )?{V} (?P<d>up|down){Q}"), self._volume_rel),
                (c(rf"(?:make it|turn it){Q} (?P<d>louder|quieter|softer)"), self._volume_rel),
                (c(rf"turn it (?P<d>up|down){Q}"), self._volume_rel),
                (c(r"(?:a bit |a little |a lot )?(?P<d>louder|quieter|softer)"), self._volume_rel),
            ]
        if has("set_qr_code"):
            V = r"(?P<v>show|display|pull up|bring up|put up|hide|remove|close|take down|get rid of)"
            self.rules += [
                (c(rf"{V} (?:the )?(?:guest )?(?:wifi|internet|network)(?: qr)?(?: code)?"), self._qr_wifi),
                (c(rf"{V} (?:the )?(?:phone )?remote(?: qr)?(?: code)?"), self._qr_remote),
            ]
        if has("set_news"):
            self.rules += [
                (c(rf"(?:turn|switch) (?:the )?news(?: headlines)? {ON_OFF}"), self._news_on_off),
                (c(rf"(?:turn|switch) {ON_OFF} (?:the )?news(?: headlines)?"), self._news_on_off),
                (c(r"(?P<v>show|hide)(?: me)? (?:the )?news(?: headlines)?"), self._news_verb),
                (c(r"(?P<v>start|stop) showing (?:the )?news(?: headlines)?"), self._news_verb),
            ]
        OPEN = r"(?P<v>open|show|expand|pull up|bring up|display)(?: me)?"
        CLOSE = r"(?P<v>close|hide|collapse|dismiss|minimize|put away)"
        if has("show_fantasy"):
            F = r"(?:my |the )?fantasy(?: basketball| league| team| matchup)*"
            self.rules += [
                (c(rf"{OPEN} {F}"), lambda m: self._set("show_fantasy", {"show": True})),
                (c(rf"{CLOSE} {F}"), lambda m: self._set("show_fantasy", {"show": False})),
            ]
        W = r"(?:the |that |this )?(?:(?:sketch|tim robinson|i think you should leave|itysl)(?: sketch| sketches)? )?wheel"
        if has("spin_sketch_wheel"):
            spin = lambda m: self._set("spin_sketch_wheel", {})
            self.rules += [
                (c(rf"(?:spin|respin)(?: (?:it|{W}))?(?: again| one more time)?"), spin),
                (c(rf"give (?:it|{W}) a(?:nother)? spin"), spin),
                (c(r"(?:pick|choose) (?:a |us a |me a )?(?:random )?(?:tim robinson |itysl |i think you should leave )?sketch"), spin),
            ]
        if has("show_sketch_wheel"):
            self.rules += [
                (c(rf"{OPEN} {W}"), lambda m: self._set("show_sketch_wheel", {"show": True})),
                (c(rf"{CLOSE} {W}"), lambda m: self._set("show_sketch_wheel", {"show": False})),
            ]
        if has("show_team"):
            P = r"(?: game| games| schedule| panel| standings| details| score)*"
            self.rules += [
                (c(rf"{OPEN} (?:the |my )?(?P<t>[a-z .]+?){P}"), self._team_open),
                (c(rf"{CLOSE} (?:the |my )?(?P<t>[a-z .]+?){P}"), self._team_close),
            ]
        if has("show_team") or has("show_fantasy"):
            self.rules.append((c(rf"{CLOSE} (?:the |that |this )?(?:panel|details?|it|that|this)"), self._close_open))
        if has("play_animation"):
            self.rules.append((c(r"(?:play|show|do|run)(?: me)? (?:an? |some )?(?:random |fun |stick figure )?(?:animation|trick)"),
                               lambda m: self._set("play_animation", {"name": "random"})))
        if music:
            self._music_rules(c)
        self.rules += [
            (c(r"(?:what time is it|what time is it here|whats the time|what is the time|tell me the time|"
               r"do you have the time|the time)"), self._time),
            (c(r"(?:what day is it|what day is it today|whats today|what is today|whats the date|what is the date|"
               r"whats todays date|what is todays date|whats the date today|what is the date today|what date is it|"
               r"whats the day today|what is the day today)"), self._date),
        ]
        if status:
            self.rules.append((c(r"(?:whats|what is) the (?P<k>brightness|volume)(?: level| setting)?"), self._level))

    def _music_rules(self, c):
        SONG = r"(?: song| track| music| spotify)?"
        self.rules += [
            (c(rf"(?:pause|stop)(?: the)?{SONG}"), lambda m: self._music(self.music.pause)),
            (c(rf"(?:resume|unpause|continue)(?: the)?{SONG}|keep playing|play(?: the)? music|play spotify"),
             lambda m: self._music(self.music.resume)),
            (c(rf"(?:skip|next)(?: the)?(?: song| track)?|(?:play )?the next (?:song|track)|skip (?:this|that)(?: song| track)?"),
             lambda m: self._music(self.music.skip)),
            (c(r"(?:previous|last|go back)(?: song| track)?|(?:play )?the (?:previous|last) (?:song|track)|go back a song"),
             lambda m: self._music(lambda: self.music.skip(True))),
            (c(r"(?:what song is this|whats playing|what is playing|whats this song|what is this song|who sings this|"
               r"what song is playing|whats this|what song is that)"), lambda m: self._music(self.music.now_playing)),
            (c(rf"(?:turn )?(?:the )?music (?:volume )?(?P<d>up|down){Q}"), self._music_rel),
            (c(rf"(?:turn )?(?:the )?(?:music|spotify) (?:volume )?(?P<d>louder|quieter|softer){Q}"), self._music_rel),
            (c(rf"(?:set |make |put |turn )?(?:the )?(?:music|spotify) volume (?:to |at )?{NUM}"), self._music_abs),
            (c(r"play (?P<q>.+?)(?: on spotify)?"), self._music_play),
        ]

    def _music(self, fn):
        from .spotify import SpotifyError
        try:
            return fn()
        except SpotifyError as e:
            return str(e)

    def _music_rel(self, m):
        delta = step(m.groupdict().get("q")) * (1 if m.group("d") in ("up", "louder") else -1)
        return self._music(lambda: self.music.change_volume(delta))

    def _music_abs(self, m):
        n = words_to_number(m.group("n"))
        return None if n is None or not 0 <= n <= 100 else self._music(lambda: self.music.set_volume(n))

    def _music_play(self, m):
        q = re.sub(r"^(?:(?:me|some|something|any|a|an|the|my|songs?|music|tracks?|albums?|artists?|bands?|by)\b ?)+", "",
                   m.group("q")).strip()
        if not q or re.search(r"\b(animation|trick|sound|chime|game|video|movie|sports?|joke|news|fantasy)\b", m.group("q")):
            return None
        by = re.fullmatch(r"(?P<t>.+?) by (?P<a>.+)", q)
        if by and not re.fullmatch(r"(?:songs?|music|tracks?)", by.group("t")):
            return self._music(lambda: self.music.play(by.group("t"), by.group("a")))
        return self._music(lambda: self.music.play(q))

    # ---- entry point ----------------------------------------------------------------------------------------
    def handle(self, heard: str):
        """What to say if this request was handled here, else None (ask Claude)."""
        t = normalize(heard)
        if not t:
            return None
        for pattern, fn in self.rules:
            m = pattern.fullmatch(t)
            if m:
                out = fn(m)
                if out is not None:
                    return out
        return None

    # ---- helpers --------------------------------------------------------------------------------------------
    def _set(self, name: str, args: dict) -> str:
        ok, text = self.run_tool(name, args)
        return speakable(text) if isinstance(text, str) and text else ("Done." if ok else "That didn't work.")

    def _status(self) -> str:
        if not self.status:
            return ""
        try:
            return self.status() or ""
        except Exception:  # noqa: BLE001 (no status: let Claude handle it)
            return ""

    def _level_of(self, what: str) -> int | None:
        m = re.search(rf"{what} (\d+)%", self._status())
        return int(m.group(1)) if m else None

    def _power(self, m):
        return self._set("set_screen_power", {"on": m.group("o") == "on"})

    def _brightness_abs(self, m):
        n = words_to_number(m.group("n"))
        return None if n is None or not 0 <= n <= 100 else self._set("set_brightness", {"percent": n})

    def _relative(self, tool: str, what: str, m, ups):
        cur = self._level_of(what)
        if cur is None:
            return None
        delta = step(m.groupdict().get("q")) * (1 if m.group("d") in ups else -1)
        return self._set(tool, {"percent": max(0, min(100, cur + delta))})

    def _brightness_rel(self, m):
        return self._relative("set_brightness", "brightness", m, ("up", "brighter", "brighten"))

    def _volume_abs(self, m):
        n = words_to_number(m.group("n"))
        return None if n is None or not 0 <= n <= 100 else self._set("set_volume", {"percent": n})

    def _volume_rel(self, m):
        return self._relative("set_volume", "volume", m, ("up", "louder"))

    def _qr_remote(self, m):
        return self._set("set_qr_code", {"which": "remote", "show": m.group("v") in SHOWING})

    def _qr_wifi(self, m):
        return self._set("set_qr_code", {"which": "guest_wifi", "show": m.group("v") in SHOWING})

    def _news_on_off(self, m):
        return self._set("set_news", {"on": m.group("o") == "on"})

    def _news_verb(self, m):
        return self._set("set_news", {"on": m.group("v") in ("show", "start")})

    def _team_aliases(self) -> dict:
        schema = (self.tools.get("show_team") or {}).get("input_schema", {})
        names = ((schema.get("properties") or {}).get("team") or {}).get("enum") or []
        out: dict = {}
        for name in names:
            low = normalize(name)
            words = low.split()
            aliases = {low, *(" ".join(words[i:]) for i in range(1, len(words)))}
            aliases |= KNOWN_ALIASES.get(low, set())
            for a in aliases:
                out.setdefault(a, set()).add(name)
        return out

    def _team(self, phrase: str):
        found = self.teams.get(normalize(phrase))
        return next(iter(found)) if found and len(found) == 1 else None

    def _team_open(self, m):
        team = self._team(m.group("t"))
        return self._set("show_team", {"team": team, "show": True}) if team else None

    def _team_close(self, m):
        team = self._team(m.group("t"))
        return self._set("show_team", {"team": team, "show": False}) if team else None

    def _close_open(self, m):
        """"Close the panel": look at what the mirror says is open."""
        mm = re.search(r"expanded panel ([^;]+)", self._status())
        if not mm:
            return None
        panel = mm.group(1).strip()
        if panel == "none":
            return "Nothing is open."
        if "fantasy" in panel and "show_fantasy" in self.tools:
            return self._set("show_fantasy", {"show": False})
        team = self._team(panel)
        return self._set("show_team", {"team": team, "show": False}) if team else None

    def _time(self, m):
        n = self.now()
        return f"It's {n.strftime('%-I %p') if n.minute == 0 else n.strftime('%-I:%M %p')}."

    def _date(self, m):
        n = self.now()
        return f"Today is {n.strftime('%A, %B')} {ordinal(n.day)}."

    def _level(self, m):
        n = self._level_of(m.group("k"))
        return None if n is None else f"The {m.group('k')} is {n} percent."
