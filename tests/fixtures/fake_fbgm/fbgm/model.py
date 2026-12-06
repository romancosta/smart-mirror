"""Stand-in for fantasy-basketball-gm's League, with the same method names the wrapper uses."""
import os
from . import espn
from .config import CONFIG


class League:
    def __init__(self, today=None):
        mode = os.environ.get("FAKE_MODE", "ok")
        if mode == "boom":
            raise ValueError("ESPN returned HTML")
        if mode == "replay":
            self.replayed = espn._get("http://example.test/league", {"x": 1})   # goes through the wrapper's replay hook
        self.today = today or __import__("datetime").date(2026, 11, 30)
        self.matchup_period = 7
        import datetime as dt
        self.week_days = [dt.date(2026, 11, 30) + dt.timedelta(days=i) for i in range(7)]
        self.team_names = {CONFIG["my_team_id"]: f"Team {CONFIG['my_team_id']} (league {CONFIG['league_id']}, season {CONFIG['season']})", 9: "Rivals"}
        self._mode = mode
        if mode == "panel":
            self.today = today or __import__("datetime").date(2026, 12, 6)
            self._panel()

    def opponent_id(self, tid=None):
        return None if self._mode == "bye" else 9

    def roster(self, tid):
        return self._players.get(tid, []) if self._mode == "panel" else tid

    # ---- FAKE_MODE=panel: what the wrapper's matchup-panel extras read --------------------------------------
    def _panel(self):
        import datetime as dt
        from types import SimpleNamespace as P
        et = dt.timezone(dt.timedelta(hours=-5))
        self.teams = {31: {"record": {"overall": {"wins": 6, "losses": 0, "ties": 0}}}, 9: {"record": {"overall": {"wins": 3, "losses": 2, "ties": 1}}}}
        self.date_sp = {self.today: 48}
        self.pro_abbrev = {10: "HOU", 21: "PHX", 15: "MIL", 26: "UTAH", 25: "OKC"}
        self.opponent = {(10, self.today): 21, (15, self.today): 26}
        self._starts = {10: dt.datetime(2026, 12, 6, 15, 30, tzinfo=et), 15: dt.datetime(2026, 12, 6, 17, 0, tzinfo=et)}
        self._players = {
            31: [P(id=1, name="Alperen Sengun", pro_team=10, lineup_slot=4, injury="ACTIVE"),
                 P(id=2, name="Kel'el Ware", pro_team=15, lineup_slot=12, injury="DAY_TO_DAY"),
                 P(id=3, name="Shai Gilgeous-Alexander", pro_team=25, lineup_slot=0, injury="ACTIVE"),   # no game today
                 P(id=4, name="Damian Lillard", pro_team=10, lineup_slot=13, injury="OUT")],            # IR: left out
            9: []}
        entry = lambda pid, stats: {"playerId": pid, "playerPoolEntry": {"player": {"stats": stats}}}
        self._rows = [{"matchupPeriodId": 7, "home": {"teamId": 9}, "away": {"teamId": 31, "pointsByScoringPeriod": {"47": 96.0, "48": 41.0},
                       "rosterForCurrentScoringPeriod": {"entries": [
                           entry(1, [{"scoringPeriodId": 48, "statSourceId": 0, "appliedTotal": 41.0}, {"scoringPeriodId": 48, "statSourceId": 1, "appliedTotal": 50.0}]),
                           entry(2, [])]}}}]

    def game_start(self, pl, day):
        return self._starts.get(pl.pro_team) if day == self.today else None

    def matchup_rows(self):
        return self._rows

    def points_so_far(self, tid):
        for side in ("home", "away"):
            if self._rows[0][side]["teamId"] == tid:
                return {int(k): v for k, v in (self._rows[0][side].get("pointsByScoringPeriod") or {}).items()}
        return {}

    def week_projection(self, roster, tid):
        return (1000.0, 400.0, 600.0) if tid != 9 else (900.5, 450.5, 450.0)

    def win_probability(self, me, opp):
        return 0.6789
