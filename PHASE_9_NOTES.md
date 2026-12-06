# Phase 9 — Team drill-down

## Built
**`modules/MMM-TeamDetail/`**: tap a team on the phone page → the mirror's bottom band shows its detail panel; the sports rows and fantasy block step aside (`hideWhileOpen`) and come back when it closes itself after `panelSeconds` (60 s, in the MMM-Control block) or on "Close team panel".
- **Standings:** 7 rows centred on your team (`standingsRows`), your team bright, plus a one-line summary.
  - Man Utd: **Premier League ⇄ Champions League** (league phase), toggled on the phone. The toggle is saved and switches an open panel live, keeping its countdown.
  - Heat: Eastern Conference by playoff seed (W-L, PCT, GB, L10, streak).
  - Dolphins: AFC East (W-L, PCT, division record, streak) + **conference seed** in the summary.
  - Canes: ACC (conference + overall record, streak) + **AP and CFP rank** in the summary.
- **Last 5 / next 5** (`fixtureCount`), reusing MMM-TeamSchedule's ESPN fetch, result letters, opponent text, ET times and postseason labels (bowl names, playoff rounds, play-in, NBA Cup). A live game heads the "next" list. Long labels shortened (`labelShort`, `competitionNames`).
- **Headlines carousel:** up to 6 (`newsCount`), rotating every 8 s (`newsRotateSeconds`), with age ("3h ago") and position (2/6). Only the headline text changes; there's no full redraw.
- Data is warmed in the background (each team once an hour, starting 60 s after boot), so a panel opens instantly. Opening refetches anything older than 10 min (`refreshAfter`); the cached view shows meanwhile.

## ESPN endpoints (all verified live 2026-12-06; trimmed captures in `tests/fixtures/espn/detail/`)
| What | URL |
|---|---|
| Standings | `https://site.api.espn.com/apis/v2/sports/<sport>/<league>/standings[?params]`. **Note `/apis/v2/`, not `/apis/site/v2/`.** EPL `soccer/eng.1`, UCL `soccer/uefa.champions` (36-team league phase), NBA `basketball/nba` (East/West), NFL `football/nfl?level=3` (divisions), ACC `football/college-football?group=1` |
| CFB polls | `.../site/v2/sports/football/college-football/rankings`: `cfp`, `ap`, `usa`, plus CFP seedings |
| Team news | `.../site/v2/sports/<sport>/<league>/news?team=<id>&limit=50`. The `teams/<id>/news` route returns nothing. Soccer "all" has no news, so the first table's league (eng.1) is used |

## Decisions and gotchas
- **NFL/CFB "team" news is mostly league-wide** (a CFP bracket story is tagged with every team). A story counts only if the headline names the team (config name, `newsKeywords`, and ESPN's own names from the standings: "Hurricanes", "Man United"), or if it's tagged with at most 3 teams (`newsMaxTeams`). Videos are skipped. On the captures, every Canes and Dolphins headline kept is about them.
- ESPN's NBA entries arrive unsorted, so they're sorted by `playoffSeed`; soccer by `rank`; NFL division by win % (ESPN's order breaks ties); CFB keeps ESPN's order (conference standings).
- The CFB standings repeat every stat for home/away/conference splits. Only the main stats are used (first by `type`/`name`), and the conference record comes from `vs. Conf.`.
- **Off-season and postseason:** if the team isn't in a table (out of Europe, off-season), the panel says "Not in the <table> table right now". With no upcoming games it says "Season over · next game TBD" and still shows the last 5. Postseason games come through MMM-TeamSchedule's season-type merge. Each part (each table, schedule, polls, news) fails independently: the last good value is kept, the panel shows `◌ stale`, and the disk cache makes it work right after a reboot.
- MagicMirror calls a node helper's `init()` itself, so the setup method is named `setup`. This was found on the first dev start.
- Team config lives once, in `TEAMS` at the top of `config.js` (sports rows, panel and phone page share it). The phone page reads the team list from this module's config.

## Tests
`tests/teamdetail.test.js` (18): every table on the real captures (columns, sorting, window, summaries, seed), polls, off-season/missing team, headline filtering on real NFL/CFB/EPL/NBA feeds, ages, fixture lists (real Heat schedule, off-season Dolphins, CFP-era Canes labels), store (full refresh, toggle, per-part failure keeps data + stale, disk cache, de-duplicated concurrent refresh, refresh age), config/renderer checks. Suite: **186 passing**.
Screenshots: `screenshots/phase9-mufc-pl.png`, `phase9-mufc-ucl.png`, `phase9-heat.png`, `phase9-canes.png`, `phase9-dolphins.png`.
