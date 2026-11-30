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
			module: "weather",
			position: "top_right",
			classes: "wx-current",
			config: {
				weatherProvider: "weathergov", // NWS, no API key
				type: "current",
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
				lat: SITE.lat,
				lon: SITE.lon,
				updateInterval: 30 * 60 * 1000,
				maxNumberOfDays: 5,
				tableClass: "medium",
				ignoreToday: false,
				showPrecipitationProbability: true,
				fade: false,
				colored: false,
				roundTemp: true,
				appendLocationNameToHeader: false
			}
		},
		{
			// Last result + next game. ESPN ids verified in PHASE_0_NOTES.md.
			// sport/league/id come from ESPN URLs (espn.com/<sport>/team/_/id/<id>). league "all" = every soccer competition.
			module: "MMM-TeamSchedule",
			position: "bottom_bar",
			config: {
				timeZone: SITE.timezone,
				teams: [
					{ name: "Man Utd", sport: "soccer", league: "all", id: "360", includeFriendlies: true },
					{ name: "Heat", sport: "basketball", league: "nba", id: "14" },
					{ name: "Canes", sport: "football", league: "college-football", id: "2390" },
					{ name: "Dolphins", sport: "football", league: "nfl", id: "15" }
				],
				updateInterval: 15 * 60 * 1000, // 15 min normally
				liveUpdateInterval: 2 * 60 * 1000, // 2 min while a game is on / about to start
				staleAfter: 60 * 60 * 1000 // show "stale" if no successful refresh for 1 h
			}
		},
		{
			// Today's high tides. Station 8722979 = NOAA "Hollywood Beach" (open-ocean side; see PHASE_0_NOTES.md).
			// Find another station: https://tidesandcurrents.noaa.gov/map/index.html?type=PredictionStations
			module: "MMM-Tides",
			position: "bottom_left",
			config: {
				station: "8722979",
				stationName: "Hollywood Beach",
				datum: "MLLW",
				units: "english",
				timeZone: SITE.timezone,
				showLows: true, // dimmed
				updateInterval: 6 * 60 * 60 * 1000 // also refetches itself right after midnight
			}
		},
		{
			// UNH quote. Needs no key (Nasdaq → Yahoo). Optional 3rd fallback: put FINNHUB_API_KEY in ~/smart-mirror/.env
			module: "MMM-Stock",
			position: "bottom_right",
			config: {
				symbol: "UNH",
				name: "UNH",
				sources: ["nasdaq", "yahoo", "finnhub"],
				intervals: { open: 60 * 1000, pre: 2 * 60 * 1000, after: 2 * 60 * 1000, closed: 15 * 60 * 1000 }
			}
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
