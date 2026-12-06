# Phase 10 — Center news widget

## Built
**`modules/MMM-CenterNews/`**: "TOP STORIES", up to 6 headlines in the upper middle of the mirror. **Off by default.** It's switched on and off from the phone page (saved across restarts), and it fetches feeds only while it's on. Each line is a headline, then dim `LOCAL`/`SPORTS` · outlet · "N sources".
- **No LLM.** There's no API key and no cost. Headlines are the outlets' own words.
- **"Biggest" = coverage.** Headlines from all feeds are grouped into stories by word overlap: rare words such as names and places count most, common words can't link two stories on their own, and local filler words ("South Florida", "Miami-Dade") never link anything. Score = number of distinct outlets + a small freshness bonus.
  - On the 2026-12-06 captures this gives: Schumer retirement (BBC, The Hill, CSM, NewsNation, UPI = 5 sources), Fort Hood execution (5), Pakistan mine attack (3), Pompano Beach shooting (CBS Miami + NBC 6), then sports (CFP bracket, bowl schedule).
- **Order:** world, national and local news always come first, then up to 2 sports stories (`maxSports`). One slot is kept for the top South Florida story (`localSlots`), with at most 2 local stories (`maxLocal`).
- **Whose headline:** the first outlet in the config's feed order that covered the story. Among that outlet's headlines, the one that shares the most words with the other outlets wins, which avoids side pieces like "BBC speaks to journalist who…".
- **Filtered out:** opinion/editorial/podcast pieces, "On This Day", items over 24 h old (`maxAgeHours`), "Live updates:/Watch:" prefixes (stripped), and sports betting/fantasy filler.
- **Fail soft:** each feed keeps its last good items (memory + `cache/`). The `◌ stale` marker shows when most feeds are failing or nothing has succeeded for 1 h. It's never blank.
- It steps aside while a team panel is open, so the middle stays clear. While it's on, it's the one module allowed in the reflection zone (enforced in `custom.css` and by a config test).

## Sources (each fetched live 2026-12-06; the list and order are in `config.js`)
| Role | Outlet | Feed | AllSides rating |
|---|---|---|---|
| National/world | BBC News | US & Canada, World | Center |
| National/world | Wall Street Journal (news, not opinion) | US, World (`feeds.content.dowjones.io`) | Center |
| National/world | Christian Science Monitor | USA, World | Center |
| National/world | UPI | Top News | wire service |
| National | NewsNation | main feed | Center |
| National | The Hill | homenews | Center |
| Local | CBS Miami (WFOR) | latest, **"Local News" items only** (its national items aren't counted as local) | local TV |
| Local | NBC 6 South Florida | local news | local TV |
| Sports | CBS Sports, Yahoo Sports | headlines | sports |
| Ranking only | AllSides | daily left/center/right roundups: adds coverage weight, never supplies the headline (it quotes partisan outlets) | balanced |

The AllSides ratings are from memory; check them at allsides.com/media-bias. Outlets are rated, feeds aren't.

**Not available or not used:**
- AP (403; no public RSS), Reuters (401; feeds discontinued), NPR (403 here; also rated Lean Left), Axios (403), Newsweek (404), ESPN RSS (empty), UPI sports (2 days stale).
- Sun-Sentinel (403), Miami Herald (times out), WLRN (404/malformed).
- Local10 (works, but half Spanish/AP duplicates).
- Google News (aggregator that mixes in partisan outlets).
- Fox, CNN, MSNBC etc. are excluded by rule, and a test enforces it.

## Gotchas
- NBC 6 dates carry no time zone ("Sun, Dec 06 2026 12:13:13 PM"). They're read as Eastern wall time, which is DST-aware and tested.
- In the cloud dev server only, BBC answered 403: MagicMirror installs its own HTTP agent, which takes a different network path in this sandbox. The same code gets 200 standalone, and so does curl. On the Pi's home connection it behaves like curl. The feed simply keeps its last items if it ever fails.
- RSS is parsed with a small built-in reader (no XML dependency). Only text is extracted, all markup is stripped, non-http links are dropped, and size is capped at 2 MB and 120 items per feed. Rendering uses `textContent`.
- MagicMirror centres `upper_third` on the 33% line, so a tall widget overlapped the weather column. `custom.css` hangs it from that line instead.

## Tests
`tests/news.test.js` (11): parsing every real feed, time zones, hostile/Atom/oversize input; per-feed filters (CBS Miami local-only, opinion, age, prefixes, betting filler); stemming; clustering on the real captures (5-outlet Schumer story, no local chaining, no mega-cluster); ranking (coverage order, news before sports, local slot, AllSides never shown, centrist + representative headline); store (all feeds, one outlet down keeps its items, all down → stale but still shown, schedule, purge removed feeds); config rules. Suite: **197 passing**.
Screenshots: `screenshots/phase10-news-off.png`, `phase10-news-on.png`, `phase10-news-and-panel.png` (news hides while a panel is open; this shot predates that change).
