# Phase 0 — Plan & live verification (2026-11-30)

All sources below were hit live from the build environment on 2026-11-30 (~04:00 ET).
Trimmed copies of the real responses are in `tests/fixtures/` and will drive the module tests.

## 1. Location
| Item | Value | Source |
|---|---|---|
| ZIP 33019 centroid | **26.0070, -80.1219** (Hollywood, FL) | `https://api.zippopotam.us/us/33019` |
| NWS office / grid | **MFL 111,61**, tz America/New_York, relativeLocation "Hollywood, FL" | `https://api.weather.gov/points/26.007,-80.1219` |
| NWS obs stations | KFLL (FLL airport), KHWO (North Perry), KOPF | `.../gridpoints/MFL/111,61/stations` |

## 2. Weather — built-in `weather` module, `weatherProvider: "weathergov"`
- No key. NWS requires a User-Agent (MagicMirror sends one).
- Forecast: `https://api.weather.gov/gridpoints/MFL/111,61/forecast` → 200. Sample: *Overnight 79 Chance Rain Showers; Monday 82 Slight Chance Rain Showers then Mostly Cloudy*.
- The provider only needs `lat`/`lon` in config; it resolves the grid itself.

## 3. Sports — ESPN public site API (no key)
Base: `https://site.api.espn.com/apis/site/v2/sports`

| Team | ESPN id | Past games | Upcoming games |
|---|---|---|---|
| Manchester United | **360** | `/soccer/all/teams/360/schedule` | `/soccer/all/teams/360/schedule?fixture=true` |
| Miami Heat | **14** | `/basketball/nba/teams/14/schedule` (+ `seasontype=1/3/5`) | same response |
| Miami Hurricanes (CFB) | **2390** | `/football/college-football/teams/2390/schedule` (+ `seasontype=3`) | same |
| Miami Dolphins | **15** | `/football/nfl/teams/15/schedule` (+ `seasontype=3`) | same |

Findings that shape the module:
- **Man Utd all competitions:** `soccer/eng.1/...` returns Premier League only (12 games). `soccer/all/...` returns PL + **UEFA Champions League** + **Carabao Cup** + club friendlies (24 past, 29 upcoming). Soccer needs two calls: results (no param) and fixtures (`?fixture=true`). Each event has `league.name` → used as the "competition" label.
  - Last: 2026-11-28 MUN 0–4 BRE (PL, **L**). Next: 2026-12-02 @ Newcastle (PL), then 12-08 vs RB Leipzig (UCL).
- **US teams:** the default call returns *regular season only*. Postseason is `seasontype=3`; NBA play-in is **`seasontype=5`**; preseason `seasontype=1`. Module will merge 2 + 3 (+5 for NBA) and sort by date.
  - Verified historical postseason shapes: Canes 2025 CFP (QF Cotton, SF Fiesta, Natl Championship — `notes[0].headline` holds the bowl/round name), Heat 2025 play-in + East R1, Dolphins 2023 AFC Wild Card.
  - Current: Heat W 124–119 @ CLE (11-29), next vs ATL 12-02 00:30Z (= Tue 7:30 PM ET). Canes W 45–11 vs BC, next **ACC Championship** vs Wake 12-05 (`notes` headline). Dolphins L 12–23 vs NYJ, next @ DEN 12-06; `byeWeek: 6`.
- **Off-season:** a future season with no schedule (`?season=2027` for NFL) returns `events: []`, 200 — module must show "Season over · next TBD" instead of blank.
- Score is `{value, displayValue}`; `competitors[].winner` true/false; draws = both false on a completed game. Times are UTC ISO → converted to ET.

## 4. Tides — NOAA CO-OPS
- Stations: `https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations.json?type=tidepredictions`, ranked by haversine distance from the 33019 centroid:

| ID | Name | Dist | Type |
|---|---|---|---|
| 8722982 | Hollywood Beach, West Lake, south end | 2.93 km | subordinate (ref 8723178) |
| **8722979** | **Hollywood Beach** | 3.73 km | subordinate (ref 8723178) |
| 8722977 | Hollywood Beach, West Lake, north end | 4.06 km | subordinate |
| 8723026 | Golden Beach, ICWW | 4.49 km | subordinate |

- **Pick: 8722979 "Hollywood Beach"** — 0.8 km farther than the closest, but it is the *open-Atlantic* station. 8722982 sits inside West Lake (a mangrove lagoon in Anne Kolb park), and its highs lag the beach by ~25 min. For "when is high tide at the beach" the ocean station is the right reference. (Confirm in questions; it's a one-line config change.)
- Request (verified 200):
  `https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=predictions&application=smart_mirror&station=8722979&date=today&datum=MLLW&time_zone=lst_ldt&units=english&interval=hilo&format=json`
  → `H 01:23 2.404 ft, L 08:24 0.275, H 13:58 2.466, L 21:03 0.383`.
- Predictions are deterministic → fetch once at startup and again just after midnight (plus a 6 h safety refresh). Will fetch `begin_date=today, range=48` so tomorrow's first high is available after today's last.

## 5. Stock — UNH
| Source | Key? | Result here | Notes |
|---|---|---|---|
| **Nasdaq** `https://api.nasdaq.com/api/quote/UNH/info?assetclass=stocks` | no | **200** | price, $ chg, % chg, and `marketStatus` ("Pre-Market"/"Open"/"After-Hours"/"Closed"). Needs browser-like UA + `Accept: application/json`. |
| Nasdaq `https://api.nasdaq.com/api/market-info` | no | 200 | `marketIndicator`, open/close times, holiday-aware |
| Yahoo `query1/2.finance.yahoo.com/v8/finance/chart/UNH` | no | 429 here | Datacenter IPs are throttled; normally OK from a home IP. Use as **fallback**. |
| Stooq CSV | no | connection dropped | Not used. |
| Finnhub `/quote` | **free key** | not tested | Optional 3rd source if `FINNHUB_API_KEY` is set in `.env`. |

Plan: Nasdaq primary → Yahoo fallback → Finnhub (only if key present) → last-good cache marked stale. Market status also computed locally (NYSE hours, ET) as a cross-check. Refresh 60 s during sessions, 15 min when closed. **No key required.**

Sample (pre-market): `$353.42 +2.01 (+0.57%) · Pre-Market`.

## 6. MagicMirror²
- Latest release **v2.38.0** (tag verified via `git ls-remote`); `engines.node: ">=22.22.2 <23 || >=24"` → Node 22 LTS from NodeSource on the Pi.
- MMM-Remote-Control latest tag **v6.2.0**.
- This repo is **public** → the Pi can `git clone` it with no credentials.

## 7. Pi OS image — recommendation
**Raspberry Pi OS Lite (64-bit), Trixie, 2026-10-06** + minimal Wayland stack (`labwc` compositor, `wlr-randr`, `seatd`), console autologin → labwc → MagicMirror (Electron) under pm2.

Why not Desktop: on a mirror, anything the desktop shows (panel, update notifier, "low voltage" toasts, wallpaper flash on boot, keyring prompts) is visible through the glass. Lite boots faster, idles ~200 MB lower, and has fewer moving parts to update. labwc is the same compositor Pi OS Desktop uses, so rotation (`wlr-randr --transform 90`) and HDMI handling are the well-trodden path. Fallback if it ever misbehaves: Desktop image + same install.sh (it will detect and skip the compositor setup).

## 8. Portrait layout (1080 × 1920 after rotation)
Pure black, white/grey text, no filled blocks. Middle ~45 % kept empty for the reflection.

```
 0 ┌────────────────────────────────────────────────────┐
   │ 4:12 AM                          ☁  79°   Hollywood │  top_left: clock
   │ Monday, November 30              feels 82°  ↑82 ↓74 │  top_right: current wx
   │                                  Mon  ☂ 82 / 74     │  top_right: 5-day
   │                                  Tue  ☁ 82 / 76     │
   │                                  Wed  ⛅ 81 / 75     │
   │                                  Thu  ☀ 80 / 73     │
   │                                  Fri  ☀ 79 / 72     │
~25%├ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─┤
   │                                                    │
   │                                                    │
   │              ( empty — reflection zone )           │
   │                                                    │
   │                                                    │
~70%├ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─┤
   │ MAN UTD   L 0–4  vs Brentford        PL             │  bottom_bar: sports
   │           next  @ Newcastle   Wed 12/2  3:15 PM  PL │  (4 teams × 2 lines)
   │ HEAT      W 124–119  @ Cleveland                    │
   │           next  vs Atlanta    Tue 12/1  7:30 PM     │
   │ CANES     W 45–11  vs Boston College                │
   │           next  vs Wake Forest Sat 12/5 12:00 PM ACC Champ│
   │ DOLPHINS  L 12–23  vs NY Jets                       │
   │           next  @ Denver      Sun 12/6  4:05 PM     │
   │                                                    │
   │ HIGH TIDE  1:23 AM · 1:58 PM      UNH  $353.42      │  bottom_left: tides
   │ low 8:24 AM · 9:03 PM (dim)       +2.01 (+0.57%)    │  bottom_right: stock
   │ Hollywood Beach                   PRE-MARKET        │
1920└────────────────────────────────────────────────────┘
```
All region assignments live in `config/config.js`; moving a module is a one-word change.

## Open items → questions (asked in chat)
Tide station, Man Utd friendlies, OS image, rotation direction.

## Future phases (out of scope now)
Audio via mirror speakers · "Steven" voice assistant / mic · presence-based wake · screen on/off schedule (smart plug for now).
