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
import urllib.request


def live_get(cached_get):
    """fbgm's espn._get, minus the on-disk copy of live data. With FRESH set, fbgm refetches every live (ttl'd)
    response on each run and never reads its saved copy back, yet still rewrites ~17 MB of JSON to the SD card per
    refresh. Live responses are fetched straight from ESPN here and never written; finished days and past seasons
    (ttl=None, never change) still go through fbgm's cache, so they are fetched once and kept."""
    def get(url, headers=None, ttl=300):
        if ttl is None:
            return cached_get(url, headers, ttl)
        req = urllib.request.Request(url, headers={"Accept": "application/json", **(headers or {})})
        if os.environ.get("ESPN_S2") and os.environ.get("SWID"):  # same cookies fbgm sends for a private league
            req.add_header("Cookie", f"espn_s2={os.environ['ESPN_S2']}; SWID={os.environ['SWID']}")
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)
    return get


def record(lg, tid):
    """Season record from ESPN's mTeam view: {"wins": 6, "losses": 0, "ties": 0}."""
    r = (lg.teams.get(tid) or {}).get("record", {}).get("overall", {})
    return {k: int(r.get(k) or 0) for k in ("wins", "losses", "ties")}


def today_games(lg, tid):
    """(points today, [players with an NBA game today]) for one fantasy team. IR players are left out.
    Points come from ESPN's box score for today's scoring period (statSourceId 0 = actual); None = not started."""
    from fbgm.config import BENCH, IR
    from fbgm import espn
    sp = lg.date_sp.get(lg.today)
    pts = {}
    for m in lg.matchup_rows():
        for side in ("home", "away"):
            s = m.get(side) or {}
            if s.get("teamId") != tid:
                continue
            for e in (s.get("rosterForCurrentScoringPeriod") or {}).get("entries", []):
                for st in e.get("playerPoolEntry", {}).get("player", {}).get("stats", []):
                    if st.get("scoringPeriodId") == sp and st.get("statSourceId") == 0:
                        pts[e["playerId"]] = st.get("appliedTotal")
    home = {}  # pro team id -> plays at home today (pro schedule is already cached by fbgm)
    for t in espn.pro_schedule():
        for g in (t.get("proGamesByScoringPeriod") or {}).get(str(sp), []):
            home[t["id"]] = g.get("homeProTeamId") == t["id"]
    games = []
    for pl in lg.roster(tid):
        start = lg.game_start(pl, lg.today)
        if start is None or pl.lineup_slot == IR:
            continue
        opp = lg.opponent.get((pl.pro_team, lg.today))
        games.append({
            "name": pl.name, "proTeamId": pl.pro_team, "oppProTeamId": opp,
            "team": lg.pro_abbrev.get(pl.pro_team, ""), "opp": lg.pro_abbrev.get(opp, ""),
            "home": home.get(pl.pro_team), "start": start.isoformat(),
            "bench": pl.lineup_slot == BENCH, "injury": pl.injury, "pts": pts.get(pl.id),
        })
    games.sort(key=lambda g: (g["bench"], g["start"], g["name"]))
    today_pts = lg.points_so_far(tid).get(sp)
    return (round(today_pts, 1) if today_pts is not None else None), games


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
        espn._get = live_get(espn._get)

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
        # Extras for the mirror's matchup panel. Optional: if fbgm's internals change, the score above still works.
        try:
            for key, tid in (("me", me), ("opp", opp)):
                out[key]["record"] = record(lg, tid)
                out[key]["todayPoints"], out[key]["games"] = today_games(lg, tid)
        except Exception as exc:  # noqa: BLE001
            print(f"matchup panel extras unavailable: {type(exc).__name__}: {exc}", file=sys.stderr)
        print(json.dumps(out))
        return 0
    except Exception as exc:  # noqa: BLE001 - one JSON error line for the node side; trace on stderr
        import traceback
        traceback.print_exc()
        print(json.dumps({"error": f"{type(exc).__name__}: {exc}"}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
