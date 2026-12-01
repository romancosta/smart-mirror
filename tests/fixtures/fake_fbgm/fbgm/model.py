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

    def opponent_id(self, tid=None):
        return None if self._mode == "bye" else 9

    def roster(self, tid):
        return tid

    def week_projection(self, roster, tid):
        return (1000.0, 400.0, 600.0) if tid != 9 else (900.5, 450.5, 450.0)

    def win_probability(self, me, opp):
        return 0.6789
