# Phase 11: News filters (from feedback on the first live run)

## Feedback
- Not interested: the Schumer re-election story, "Runner hurt in Colombia crash improving, says team" (vague, irrelevant), and "Man shot and killed in Pompano Beach, BSO says" (routine).
- Wanted: the CFP bracket story ("Alabama left out").

## Built (still no AI; plain rules you can edit)
- **`hideTopics`** in the `MMM-CenterNews` block of `config.js`. A story is skipped when most of its headlines match a topic, unless enough outlets cover it.
  - *Election chatter*: re-election, retirement, "won't seek", "running for", campaigns, primaries, candidates, 2028. Applies to news only, so a player retiring still shows in sports.
  - *Routine crime and accidents*: shot, shooting, crash, arrested, "police say", BSO, hurt, injured, "plunges", etc. These still show if **3+ outlets** cover the story (e.g. the Fort Hood execution).
- **`sportsInterests`**: sports stories must mention one of your teams or what you follow: Dolphins, Heat, Canes/Hurricanes, Man Utd, college football / CFP / bowl / playoff, NFL, NBA, Premier League, Champions League, World Cup. This drops cricket and similar.
- **Phone page → News → "Hide stories mentioning"**: add or remove up to 20 words or short phrases. They're matched as whole words (so "Schumer" also matches "Schumer's"), and one match hides the whole story. Entries are validated on both the phone and the server: 2–30 letters, numbers, spaces and `.'&-`, nothing else. The list is saved in `data/settings.json`.

## Result on the same 2026-12-06 feeds
- **Before:** Schumer (5 sources), Fort Hood, Pakistan mine, Pompano shooting, CFP bracket, bowl schedule.
- **After:** Fort Hood, Pakistan mine, Cuba leaflet flight (local), F-16 friendly-fire probe, CFP bracket, bowl schedule.
- Live feeds this evening: Schumer, Pompano and the canal crash are gone; the CFP bracket stays.

## Tests
- `tests/news.test.js`: filters on the real captures (Schumer gone, local shooting gone, Fort Hood kept because 3+ outlets, CFP kept, still a full list, a hidden word removes its story, a bad pattern is ignored); whole-word matching.
- `tests/control.test.js`: hide-list validation (markup, regex, too long, too many, wrong types rejected; trimmed and deduplicated; sanitize drops tampered entries).
- Suite: **199 passing**.
- Screenshots: `screenshots/phase11-phone-hide.png`, `phase11-news-filtered.png`.
