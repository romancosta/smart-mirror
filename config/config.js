/* MagicMirror² config for the converted mirror (portrait 1080x1920).
 * Every tunable lives in SITE below or in a module's config block — nothing is hard-coded in modules.
 * After editing on the Pi:  pm2 restart magicmirror
 */
const SITE = {
	// 33019 (Hollywood, FL) ZIP centroid — see PHASE_0_NOTES.md
	lat: 26.007,
	lon: -80.1219,
	locationName: "Hollywood",
	timezone: "America/New_York"
};

// Your teams: used by the sports rows (MMM-TeamSchedule), the team detail panel and the phone page.
// sport/league/id come from ESPN URLs (espn.com/<sport>/team/_/id/<id>). league "all" = every soccer competition.
// standings: the table(s) the detail panel can show (ESPN /apis/v2/sports/<sport>/<league>/standings?<params>);
// the panel picks the group that contains the team. More than one = a toggle on the phone page.
const TEAMS = [
	{
		name: "Man Utd", sport: "soccer", league: "all", id: "360", includeFriendlies: true,
		standings: [
			{ label: "Premier League", league: "eng.1" },
			{ label: "Champions League", league: "uefa.champions" }
		]
	},
	{ name: "Heat", sport: "basketball", league: "nba", id: "14", standings: [{ label: "East", league: "nba" }] },
	{ name: "Canes", sport: "football", league: "college-football", id: "2390", standings: [{ label: "ACC", league: "college-football", params: "group=1" }] },
	{ name: "Dolphins", sport: "football", league: "nfl", id: "15", standings: [{ label: "AFC East", league: "nfl", params: "level=3" }] }
];

const config = {
	address: "0.0.0.0", // listen on LAN so Remote-Control works from your phone
	port: 8080,
	basePath: "/",
	// Loopback + private LAN ranges only. MagicMirror normalises IPv4-mapped IPv6 clients to plain IPv4, so
	// CIDR entries must be plain IPv4 ("192.168.0.0/16"); the "::ffff:a.b.c.d/nn" form in MM's sample never matches.
	ipWhitelist: [
		"127.0.0.1", "::1",
		"192.168.0.0/16", "10.0.0.0/8", "172.16.0.0/12"
	],
	useHttps: false,

	language: "en",
	locale: "en-US",
	logLevel: ["INFO", "LOG", "WARN", "ERROR"],
	timeFormat: 12,
	units: "imperial",

	modules: [
		{ module: "alert" },
		{
			// Appears ONLY while the Wi-Fi setup hotspot is up (no known network found): tells you how to join one.
			module: "MMM-WifiSetup",
			position: "top_bar",
			config: { showPassword: true }
		},
		{
			module: "clock",
			position: "top_left",
			config: {
				timezone: SITE.timezone,
				displaySeconds: false,
				showPeriodUpper: true,
				dateFormat: "dddd, MMMM D"
			}
		},
		{
			// UNH quote. Needs no key (Nasdaq → Yahoo). Optional 3rd fallback: put FINNHUB_API_KEY in ~/smart-mirror/.env
			module: "MMM-Stock",
			position: "top_left",
			config: {
				symbol: "UNH",
				align: "left",
				name: "UNH",
				sources: ["nasdaq", "yahoo", "finnhub"],
				intervals: { open: 60 * 1000, pre: 2 * 60 * 1000, after: 2 * 60 * 1000, closed: 15 * 60 * 1000 }
			}
		},
		{
			// The Pi's CPU temperature as a small car-style gauge (C … H) under the ticker. Reading it is one tiny file read.
			module: "MMM-PiTemp",
			position: "top_left",
			config: {
				updateInterval: 15 * 1000,
				units: "F",
				minC: 30, // dial: "C" end (°C), low enough that a cool idle Pi still moves the needle…
				maxC: 85, // …"H" end = where the overheat guard powers the Pi off
				warnC: 75 // danger band on the dial from here (the Pi 4 throttles at 80 °C)
			}
		},
		{
			// API usage, beside the temperature gauge: the limit you're closest to (Claude credit, monthly budget or
			// ElevenLabs credits), as a percentage. Phone Info → API usage: enter the credit you loaded and open the
			// full table (day/week/month/year/all time) in the middle of the screen. Claude cost is estimated from
			// the voice assistant's logged token counts (data/voice-usage.jsonl); ElevenLabs credits come from its API.
			module: "MMM-Usage",
			position: "top_left",
			config: { warnPct: 80, defaultModel: "claude-sonnet-5-5" }
		},
		{
			// Album art, title, artist and progress while Spotify plays on the mirror (see scripts/setup-music.sh); hidden otherwise.
			// Fed by the voice assistant's Spotify updates, so it costs nothing extra. enabled: false = never show it.
			module: "MMM-NowPlaying",
			position: "top_left",
			config: { enabled: true, width: 430, artSize: 104 }
		},
		{
			module: "weather",
			position: "top_right",
			classes: "wx-current",
			config: {
				weatherProvider: "weathergov", // NWS, no API key
				type: "current",
				// Units are explicit (not inherited from the global setting): US units, Fahrenheit.
				units: "imperial",
				tempUnits: "imperial",
				windUnits: "imperial",
				degreeLabel: true, // shows 82°F, so a wrong unit is obvious at a glance
				lat: SITE.lat,
				lon: SITE.lon,
				updateInterval: 10 * 60 * 1000,
				showHumidity: "feelslike",
				showSun: false,
				appendLocationNameToHeader: false,
				roundTemp: true
			}
		},
		{
			module: "weather",
			position: "top_right",
			header: "5-Day Forecast",
			config: {
				weatherProvider: "weathergov",
				type: "forecast",
				units: "imperial",
				tempUnits: "imperial",
				windUnits: "imperial",
				lat: SITE.lat,
				lon: SITE.lon,
				updateInterval: 30 * 60 * 1000,
				maxNumberOfDays: 5,
				tableClass: "medium",
				ignoreToday: false,
				// Weekday names for every row ("Thu", "Fri", ...), no "Tomorrow". The first row is relabeled
				// "Today" in custom.css (MM has no option for "Today" + weekday names).
				absoluteDates: true,
				forecastDateFormat: "ddd",
				showPrecipitationProbability: true,
				fade: false,
				colored: false,
				roundTemp: true,
				appendLocationNameToHeader: false
			}
		},
		{
			// Today's high tides. Station 8722979 = NOAA "Hollywood Beach" (open-ocean side; see PHASE_0_NOTES.md).
			// Find another station: https://tidesandcurrents.noaa.gov/map/index.html?type=PredictionStations
			module: "MMM-Tides",
			position: "top_right",
			config: {
				station: "8722979",
				stationName: "Hollywood Beach",
				datum: "MLLW",
				units: "english",
				timeZone: SITE.timezone,
				align: "right",
				showLows: true, // dimmed
				updateInterval: 6 * 60 * 60 * 1000 // also refetches itself right after midnight
			}
		},
		{
			// Top stories, OFF by default: switch on/off from the phone page. The one module allowed in the middle.
			// Center-rated outlets (AllSides ratings; see PHASE_10_NOTES.md), ranked by how many of them cover a story.
			// News (world, national, local) always comes before sports. rankOnly = counted, never shown.
			module: "MMM-CenterNews",
			position: "upper_third",
			config: {
				count: 6,
				maxSports: 2,
				localSlots: 1, // keep room for the top South Florida story
				maxAgeHours: 24,
				updateInterval: 15 * 60 * 1000, // only while switched on
				timeZone: SITE.timezone,
				// Story types to skip. A story is skipped when most of its headlines match `pattern` (case-insensitive),
				// unless at least `unlessSources` outlets cover it. `newsOnly` leaves sports stories alone (a player retiring or injured). Add one-off words from the phone page instead ("Hide stories mentioning").
				hideTopics: [
					{ name: "election chatter", newsOnly: true, pattern: String.raw`\b(re-?elect\w*|retir\w*|(won[’']?t|not|will not) (seek|run)|seek\w* (another|a \w+) term|run(s|ning)? for|succeed\w* \w+ in 20\d\d|(presidential|senate|governor\w*|reelection) (campaign|bid|race)|campaign trail|primar(y|ies)|polls? (show|find)\w*|candidates?|20(28|30|32))\b` },
					{ name: "routine crime and accidents", newsOnly: true, pattern: String.raw`\b(shot|shooting|stabb\w+|homicide|murder\w*|dies after|crash\w*|wreck|collision|arrest\w*|charged|carjack\w*|robber(y|ies)|burglar\w*|deputies|police say|BSO|hurt|injur\w*|plunges?|drown\w*|missing)\b`, unlessSources: 3 }
				],
				// Your teams: a story about them that 2+ outlets cover leads the sports section (e.g. a Man Utd fan protest).
				followedTeams: ["Manchester United", "Man Utd", "Man United", "Dolphins", "Miami Heat", "Heat", "Hurricanes", "Canes"],
				// Other sports stories must mention one of these (whole words, any case).
				sportsInterests: ["college football", "College Football Playoff", "CFP", "bowl", "playoff", "NFL", "NBA", "Premier League", "Champions League", "World Cup"],
				// Order = preference for whose headline is shown when several outlets cover a story.
				feeds: [
					{ name: "BBC", url: "https://feeds.bbci.co.uk/news/world/us_and_canada/rss.xml" },
					{ name: "BBC", url: "https://feeds.bbci.co.uk/news/world/rss.xml" },
					{ name: "WSJ", url: "https://feeds.content.dowjones.io/public/rss/RSSUSnews" },
					{ name: "WSJ", url: "https://feeds.content.dowjones.io/public/rss/RSSWorldNews" },
					{ name: "CS Monitor", url: "https://rss.csmonitor.com/feeds/usa" },
					{ name: "CS Monitor", url: "https://rss.csmonitor.com/feeds/world" },
					{ name: "UPI", url: "https://rss.upi.com/news/top_news.rss" },
					{ name: "NewsNation", url: "https://www.newsnationnow.com/feed/" },
					{ name: "The Hill", url: "https://thehill.com/homenews/feed/" },
					{ name: "CBS Miami", url: "https://www.cbsnews.com/miami/latest/rss/main", local: true, onlyCategories: ["Local News"] },
					{ name: "NBC 6", url: "https://www.nbcmiami.com/news/local/feed/", local: true },
					{ name: "CBS Sports", url: "https://www.cbssports.com/rss/headlines/", sports: true },
					{ name: "Yahoo Sports", url: "https://sports.yahoo.com/rss/", sports: true },
					// Your teams' own news (ESPN's JSON news API; the NFL and college ones are mostly league-wide)
					{ name: "BBC Sport", url: "https://feeds.bbci.co.uk/sport/football/teams/manchester-united/rss.xml", sports: true },
					{ name: "ESPN", url: "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/news?team=360&limit=50", format: "espn", sports: true },
					{ name: "ESPN", url: "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/news?team=14&limit=50", format: "espn", sports: true },
					{ name: "ESPN", url: "https://site.api.espn.com/apis/site/v2/sports/football/nfl/news?team=15&limit=50", format: "espn", sports: true },
					{ name: "ESPN", url: "https://site.api.espn.com/apis/site/v2/sports/football/college-football/news?team=2390&limit=50", format: "espn", sports: true },
					{ name: "AllSides", url: "https://www.allsides.com/rss/news", rankOnly: true } // left/center/right roundups
				]
			}
		},
		{
			// Team detail panel, opened from the phone page: standings, last/next 5, rotating headlines (ESPN).
			// Invisible until opened; while open it replaces the sports rows + fantasy block, then closes itself
			// after MMM-Control's panelSeconds.
			module: "MMM-TeamDetail",
			position: "bottom_bar",
			config: {
				teams: TEAMS,
				timeZone: SITE.timezone,
				standingsRows: 7,
				fixtureCount: 5,
				newsCount: 6,
				newsRotateSeconds: 8
			}
		},
		{
			// Last result + next game. ESPN ids verified in PHASE_0_NOTES.md. Teams: TEAMS at the top of this file.
			module: "MMM-TeamSchedule",
			position: "bottom_bar",
			config: {
				timeZone: SITE.timezone,
				teams: TEAMS,
				updateInterval: 15 * 60 * 1000, // 15 min normally
				liveUpdateInterval: 60 * 1000, // 1 min while a game is on / about to start (also how fast sound cues react)
				staleAfter: 60 * 60 * 1000, // show "stale" if no successful refresh for 1 h
				hideOffseason: true, // hide a team when its season ends (also a switch on the phone page)…
				offseasonLeadDays: 7 // …until this many days before its next game
			}
		},
		{
			// This week's fantasy matchup. Runs your fantasy-basketball-gm model (pinned in versions.env) on the Pi itself.
			// Polls every 5 min inside the windows below (ET); outside them the last result stays up.
			// leagueId/teamId come from the ESPN league URL; the league is public so no login is needed.
			module: "MMM-Fantasy",
			position: "bottom_bar",
			config: {
				leagueId: 153490,
				teamId: 31, // Hollywood Beach Ballers
				timeZone: SITE.timezone,
				windows: [
					{ days: [1, 2, 3, 4, 5], start: "19:00", end: "01:00" }, // weekday evenings
					{ days: [0, 6], start: "12:00", end: "01:00" } // weekends from noon
				],
				updateInterval: 5 * 60 * 1000,
				winProb: true // show win probability (the model's simulation, ~0.2 s per poll); false = projected margin instead
			}
		},
		{
			// Animations of one stick character across the middle of the mirror. No screen position: it draws its own
			// layer only while one plays and hides the news widget meanwhile.
			//   - The phone page's unmarked egg (bottom of the page): he strolls in, shares his opinion of you, strolls out (~12 s).
			//   - Randomly by itself: he cartwheels across (~4 s). At most maxPerDay a day, at least minGapMinutes apart
			//     (60 = never two in one hour), only inside `window`, and not while a team / fantasy panel is up.
			//     Today's count is kept in ~/smart-mirror/data/egg-schedule.json so a restart can't reset it.
			module: "MMM-Egg",
			config: {
				heightPx: 420,
				speed: 190, // px/s: a slow, nonchalant stroll
				raise: 0.3, hold: 0.9, lower: 0.3, // the opinion: 1.5 s from arm moving to arm back down
				cartwheelSpeed: 460, // px/s across the screen
				random: {
					enabled: true, // false = the cartwheel never plays on its own
					animations: ["cartwheel", "sprint", "runby", "wipeout", "parabike", "moonwalk", "pogo", "skate", "peekaboo", "panic"],
					maxPerDay: 5,
					minGapMinutes: 60,
					extraMinutesMax: 300, // after the gap, a random 1…300 min more (about 4 a day inside the window: mostly 3-5, sometimes 2)
					window: { start: "08:00", end: "22:00" },
					timeZone: SITE.timezone
				},
				hide: ["MMM-CenterNews"]
			}
		},
		{
			// Sound cues on the mirror speakers (no on-screen UI). Switch on/off and test each sound from the phone page.
			// Basketball ("key-moments"): tipoff, end of each quarter, 2 min left in the 4th, lead changes in the last 2 min.
			// Soccer / football ("scores"): every score either way. Any team: a chime when a game ends in a win.
			// Fantasy: a swoosh when the lead changes hands. Own sounds: modules/MMM-Sounds/sounds/custom/<event>.wav.
			module: "MMM-Sounds",
			config: {
				quietHours: { start: "23:00", end: "09:00" }, // nothing plays in this window (test plays still do)
				timeZone: SITE.timezone,
				minGapSeconds: 4, // at least this long between two sounds
				profiles: { basketball: "key-moments", soccer: "scores", football: "scores" },
				sounds: { "final-loss": null } // event → file in sounds/ (null = silent); see lib/defaults.js for the rest
			}
		},
		{
			// Optional animated scene behind everything (beach, mountains, city, northern lights, desert), picked and dimmed on
			// the phone page (Screen → Background). Off (plain black) until chosen. No screen position: it fills the screen.
			module: "MMM-Backdrop"
		},
		{
			// One photo sent from the phone page (Screen → Photo), shown in the empty band between the top widgets and the
			// sports rows; it sizes itself to that band. Saved as ~/smart-mirror/data/photo.jpg (Remove deletes it).
			module: "MMM-Photo"
		},
		{
			// A prize wheel of every "I Think You Should Leave" sketch (Seasons 1-3; list in modules/MMM-Wheel/sketches.js).
			// Phone page Fun tab: show/hide it, spin, pick seasons, "no repeats". Voice: "Hey Mirror, spin the wheel".
			// No screen position: it sits in the empty middle band while up, hides the news meanwhile, and goes away by
			// itself 10 min after the last spin (MMM-Control's wheelMinutes).
			module: "MMM-Wheel"
		},
		{
			// Phone page: http://mirror.local:8080/control (LAN only). Stock picker, team details, news toggle, screen.
			// Optional PIN: CONTROL_PIN in ~/smart-mirror/.env. Settings it saves: ~/smart-mirror/data/settings.json.
			// Small QR code to it left of the temperature, always on. A guest Wi-Fi QR (your image in data/) can be switched on beside it.
			module: "MMM-Control",
			position: "top_center",
			config: {
				panelSeconds: 60, // team / fantasy panels close themselves after this long
				qrSize: 130, // px
				qrCenterX: 705, // px from the left: the remote QR (always on), right part of the gap between the clock and the temperature
				wifiCenterX: 535, // px from the left: the guest Wi-Fi QR (switch on the phone page), left of the remote QR
				qrCenterY: 132, // px from the top: centre of the band above the 5-day forecast divider
				qrInvert: true, // white-on-black QR; set false if a phone won't scan it
				audioCard: "Headphones", // speakers for the phone page's volume slider (null = no slider)
				audioControl: "PCM"
			}
		},
		{
			// Voice assistant: say "Hey Mirror" ("Hey Jarvis" until setup-voice.sh --wake-word), then ask anything. Claude answers in a natural ElevenLabs voice. A small pill at the
			// bottom shows listening / thinking / speaking. Set up (Python, mic test, keys) with ~/smart-mirror/scripts/setup-voice.sh;
			// keys live only in ~/smart-mirror/data/voice.env. Not set up = nothing on screen. Other options: voice/mirror_voice/assistant.py DEFAULTS.
			module: "MMM-Voice",
			position: "bottom_bar",
			config: {
				location: `${SITE.locationName}, Florida`,
				timezone: SITE.timezone,
				wakeWord: "auto", // "Hey Mirror" (bundled model); "hey_jarvis" or another built-in name to switch
				customSensitivity: 0.5, // "Hey Mirror": raise (e.g. 0.65) if it misses you, lower if it wakes up on its own
				micGain: 75, // % of the USB mic volume, set at every start (0 = leave it alone); raise if it barely hears you
				wakeThreshold: 0.5, // raise (e.g. 0.6) if it wakes up on its own; lower if it misses you
				followUpSeconds: 6, // after an answer, listen this long for a follow-up without the wake word (0 = off)
				model: "claude-sonnet-5-5", // Sonnet: about half the price of Opus 5.5 per word
				effort: "low", // low = quickest answers
				webSearch: true, // lets it look up news, scores, hours… (about 1¢ per search)
				music: true, // Spotify on the mirror's speaker ("Hey Mirror, play Radiohead"); needs scripts/setup-music.sh and Spotify Premium, ignored until then
				musicWakeThreshold: 0.65, // wake-word bar while music plays (the mic hears it too): lower if it misses you, raise if it wakes by itself
				commands: true, // lets it change the mirror like the phone remote does ("dim the screen a bit", "show the Heat")
				localCommands: true, // simple commands, the time and the date are handled on the Pi with no Claude (false = always ask Claude)
				voiceId: "onwK4e9ZLuTAKqWW03F9", // ElevenLabs voice: Daniel, a built-in "Default" voice (free plan OK; Voice Library voices need a paid plan). null = the one saved by setup-voice.sh
				ttsModel: "eleven_flash_v2_5",
				// Said at random after the wake word, instead of the chime ([] = chime). Lines with ¿ ¡ ñ or accents use spanishVoiceId.
				// A real recording of a line plays instead of the voice: data/greetings/<first 16 hex of sha1(line)>.wav, 16-bit mono 24 kHz.
				// How often each one comes up is set on the phone page (Sound tab); equal until then.
				greetings: ["Hey, what's up?", "Yo, what's good?", "Hey! How can I help?", "¿Qué bola, asere?", "Dímelo.", "¿Qué hay, socio?"],
				spanishVoiceId: null, // a native Spanish ElevenLabs voice for those lines (null = the voice above, with a slight accent)
				bottom: 60 // px from the bottom of the screen
			}
		},
		{
			// MUST stay above MMM-Remote-Control: blocks its unauthenticated web-UI routes for config save, module
			// install, update, shutdown and shell commands (see PHASE_7_NOTES.md). Show/hide/monitor/brightness still work.
			module: "MMM-RemoteGuard"
		},
		{
			// Phone control at http://mirror.local:8080/remote.html (LAN only). No on-screen UI.
			module: "MMM-Remote-Control",
			config: {
				secureEndpoints: true,
				showQRCode: false
			}
		}
	]
};

/*************** DO NOT EDIT THE LINE BELOW ***************/
if (typeof module !== "undefined") { module.exports = config; }
