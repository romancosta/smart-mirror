#!/usr/bin/env python3
"""Print this week's fantasy matchup as one JSON object, using the fantasy-basketball-gm model unchanged.

  matchup_json.py --fbgm-dir DIR --league-id N --team-id N --season YYYY [--today YYYY-MM-DD] [--win-prob]

Environment:
  FBGM_OFFLINE_DIR   replay recorded ESPN responses (files named like fbgm's .cache) instead of calling ESPN (tests)
  ESPN_S2 / SWID     optional cookies, only needed if the league is private (read by fbgm itself)

Exit 0 + JSON on stdout on success; exit 1 + {"error": "..."} on failure. Diagnostics go to stderr.
"""
import argparse
import datetime as dt
import hashlib
import json
import os
import sys


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--fbgm-dir", required=True)
    ap.add_argument("--league-id", type=int, required=True)
    ap.add_argument("--team-id", type=int, required=True)
    ap.add_argument("--season", type=int, required=True)
    ap.add_argument("--today", help="YYYY-MM-DD (ET); tests only")
    ap.add_argument("--win-prob", action="store_true", help="also run the 4000-run week simulation (slow on a Pi)")
    a = ap.parse_args(argv)

    sys.path.insert(0, a.fbgm_dir)
    try:
        from fbgm import espn
        from fbgm.config import CONFIG
        from fbgm.model import League
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"error": f"cannot import fbgm from {a.fbgm_dir}: {exc}"}))
        return 1

    CONFIG.update(league_id=a.league_id, my_team_id=a.team_id, season=a.season)
    offline = os.environ.get("FBGM_OFFLINE_DIR")
    if offline:
        def replay(url, headers=None, ttl=None):
            key = hashlib.sha1((url + json.dumps(headers or {}, sort_keys=True)).encode()).hexdigest()
            path = os.path.join(offline, key + ".json")
            if not os.path.exists(path):
                raise RuntimeError(f"offline replay: no recording for {url}")
            with open(path) as f:
                return json.load(f)
        espn._get = replay
    else:
        espn.FRESH = True  # scores change by the minute; never serve the 5-minute cache

    try:
        lg = League(dt.date.fromisoformat(a.today) if a.today else None)
        me, opp = a.team_id, lg.opponent_id(a.team_id)
        if opp is None:
            print(json.dumps({"error": "no opponent this week (bye or playoffs)", "week": lg.matchup_period}))
            return 1
        sides = {}
        for key, tid in (("me", me), ("opp", opp)):
            total, actual, future = lg.week_projection(lg.roster(tid), tid)
            sides[key] = {"id": tid, "name": lg.team_names[tid], "actual": round(actual, 1),
                          "projRest": round(future, 1), "projTotal": round(total, 1)}
        out = {
            "ok": True,
            "week": lg.matchup_period,
            "weekDays": [d.isoformat() for d in lg.week_days],
            "today": lg.today.isoformat(),
            "me": sides["me"],
            "opp": sides["opp"],
            "margin": round(sides["me"]["projTotal"] - sides["opp"]["projTotal"], 1),
            "winProb": round(lg.win_probability(me, opp), 3) if a.win_prob else None,
        }
        print(json.dumps(out))
        return 0
    except Exception as exc:  # noqa: BLE001 - one JSON error line for the node side; trace on stderr
        import traceback
        traceback.print_exc()
        print(json.dumps({"error": f"{type(exc).__name__}: {exc}"}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
