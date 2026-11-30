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
	// Loopback + private LAN ranges only. Nothing from the internet can reach it.
	ipWhitelist: [
		"127.0.0.1", "::ffff:127.0.0.1", "::1",
		"::ffff:192.168.0.0/16", "::ffff:10.0.0.0/8", "::ffff:172.16.0.0/12"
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
