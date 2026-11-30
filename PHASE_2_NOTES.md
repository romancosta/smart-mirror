# Phase 2 — Sports module (MMM-TeamSchedule)

## Built
`modules/MMM-TeamSchedule/`
- `lib/espn.js` — builds ESPN schedule URLs, fetches, normalizes and de-duplicates events. Soccer `league: "all"` = results + `?fixture=true` (every competition). US leagues request each season type: NBA 1/2/3/5 (pre/regular/playoffs/play-in), NFL 1/2/3, CFB 2/3.
- `lib/summarize.js` — picks last completed / live / next game. Formats `W 124–119 @ Cavaliers`, `vs #8 Wake Forest`, `Tomorrow 7:30 PM` (ET), and the competition label.
- `lib/store.js` — last-good cache (memory + `cache/<id>.json` on disk), stale detection, adaptive polling.
- `node_helper.js` (fetch loop; re-renders every minute) and `MMM-TeamSchedule.js` (rendering only). Greyscale CSS.
- Config: `config/config.js` → `MMM-TeamSchedule` block (teams, intervals, staleAfter, timeZone). Position `bottom_bar`.
- Tests: `tests/teamschedule.test.js`, 20 tests (25 total with config). All use the real ESPN responses saved in Phase 0.

## Behaviour
| Situation | Shown |
|---|---|
| Normal | Line 1: result, score, opponent, date, competition. Line 2: `next`, opponent, ET day/time, competition |
| Soccer competition | ESPN league name: Premier League / UEFA Champions League / Carabao Cup / FA Cup / Club Friendly |
| Postseason | ESPN's note: `CFP Quarterfinal · Goodyear Cotton Bowl Classic`, `AFC Wild Card`, `East 1st Round - Game 3`, `Play-In · East - 8th Seed Game`, `ACC Championship`. Sponsor text ("Presented by…") removed |
| Football regular season | `NFL · Week 13`, `NCAAF · Week 13` |
| Bye week | The next game is simply two weeks out |
| Off-season | Last game + "Season over · next game TBD". Checks next season's schedule automatically and shows it once ESPN publishes it |
| Live game | `LIVE 54–48 vs Hawks 6:12 - 3rd`. Polls every 2 min from 30 min before tip-off |
| Postponed/canceled | Skipped. Unknown kickoff time shows `TBD` |
| Fetch fails | Keeps showing the last good data with a dim `◌ stale` under the team name. Stale = a refresh failed, or no success for over 1 h |
| After reboot | Cached data appears right away (marked stale) until the first successful refresh |

## Decisions
- Friendlies **included** for Man Utd (your answer). Switch off with `includeFriendlies: false`.
- All formatting happens on the server, so the browser side only draws what it gets and is hard to break.
- Rate: 4 teams × 2–4 calls every 15 min ≈ 50 calls/h. That's well within what ESPN's public API normally tolerates.
- Opponent names use ESPN `shortDisplayName` (Cavaliers, Brentford, Wake Forest). Change per team or globally with `opponentName`.

## Gotchas
- ESPN's no-parameter schedule call returns **regular season only**. Without `seasontype=3`/`5`, playoff games would never show.
- ESPN `season.year` means *today's* season, not the season the response holds, so the module uses `requestedSeason.year`.
- ESPN numbers NBA seasons by their ending year (2027 = 2026-27).
- This is an undocumented public API and could change. If it does, every team shows stale data rather than going blank, and the tests pin down the response shape we rely on.

## Changing teams
Look up the team on espn.com. The URL has the sport/league/id (e.g. `espn.com/nba/team/_/name/mia/miami-heat` → the id is in `site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/mia`). Edit the `teams` array, then `pm2 restart magicmirror`. Full walkthrough in the README (Phase 4).
