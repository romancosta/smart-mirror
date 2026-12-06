# Phase 12: Fantasy matchup panel, team records, your-team news

## Fantasy
- **Records next to the names** on the mirror's fantasy block, smaller and dim: "Hollywood Beach Ballers 6-0", "Michael's Magnificent Team 3-3". Ties are shown only when there are any ("3-2-1").
- **Phone page → Teams → "Fantasy matchup"** opens the matchup panel in the bottom band. It closes after 60 s (`panelSeconds`), and "Close panel" closes it sooner. Only one panel is up at a time: opening a team closes the fantasy panel and vice versa. The sports rows and the news step aside while it's up.
- **Panel contents:** the matchup (scores, records, projection, win %), then for each side "TODAY · <team>" with that day's fantasy points. Below that, every player with an NBA game that day:
  - Name, `vs`/`@` opponent, and the tip-off time, or the live clock ("3rd 4:12") or "Final".
  - The player's fantasy points.
  - Bench players are dimmed and marked `BN`, injury tags show as OUT/DTD/Q, and IR players are left out.
  - Live games are brighter.
- **Data sources:**
  - The fantasy model wrapper (`python/matchup_json.py`) now also outputs each side's `record` (ESPN `mTeam`) and today's games. Points come from ESPN's box score for today's scoring period (`statSourceId 0` = actual), which the model already downloads, so there are no extra requests. These extras are optional: if fbgm's internals change, the score still works and the panel says "Today's games aren't available yet".
  - Live game status comes from ESPN's public NBA scoreboard (fantasy `proTeamId` = ESPN team id). It's fetched only while the panel is open, once a minute.
  - Opening the panel also reruns the matchup if the last run is over 2 min old (`detailRefreshAfter`).
- **First start after the update:** the cached matchup has no records yet, so the module refetches once right away.
- Verified live on 2026-12-06: records 6-0 / 3-3 for all 8 teams, and today's rosters with tip-off times from the scoreboard. Per-player daily points were checked on yesterday's box score (Clingan 40 + Spencer 56 = the team's 96).

## News: your teams
- Example: the Man Utd fan blockade at Carrington (Dec 5) was covered by BBC Sport and ESPN, but none of the general news feeds or US sports feeds carried it.
- **New sources (sports):**
  - BBC Sport's Man Utd feed.
  - ESPN's news API for Man Utd, Heat, Dolphins and Canes (the NFL and college ones are mostly league-wide).
- **`followedTeams`** (config.js): a sports story about your teams that 2+ outlets cover (`teamMinSources`) leads the sports section, in one slot (`teamSlots`), so the CFP story still shows.
  - Headlines about the same team join at a looser word-overlap threshold, because a team's big day is told in very different words ("fan blockade", "kick-off delayed", "win after protests").
  - "Man Utd", "Man United" and "Manchester United" count as the same name.
- **Checked on the real feeds:**
  - Dec 5, 9 PM: sports leads with "Man Utd v Coventry kicks off 95 minutes late after fan blockade" (BBC Sport + ESPN).
  - Dec 6: the follow-up "Glazer 'doesn't blame' fans for frustration, but what next for Man Utd?" leads, then the CFP bracket story.
- The crime/accident filter now applies to news only, so player injuries and team stories with "police" in them aren't dropped.

## Tests
- `tests/fantasy.test.js`: wrapper extras against the stand-in model (records, today's games, box-score points, IR and bench, missing internals); record/name formatting; scoreboard parsing (real capture plus live/final); panel before tip-off, live, final, scoreboard down, next-morning label; one-time cache upgrade.
- `tests/control.test.js`: fantasy open/close, one panel at a time, timer, not configured.
- `tests/news.test.js`: the protest leads sports that evening and the follow-up the next day; one team slot; name aliases; ESPN JSON parsing.
- Suite: **206 passing**.
- Screenshots: `screenshots/phase12-fantasy-record.png`, `phase12-fantasy-panel.png`, `phase12-phone-fantasy.png`.
