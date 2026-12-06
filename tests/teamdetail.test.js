// MMM-TeamDetail tests: real ESPN standings / news / rankings captured 2026-12-06 (tests/fixtures/espn/detail) and
// the Phase 0 schedule captures (tests/fixtures/espn).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const lib = path.join(ROOT, "modules", "MMM-TeamDetail", "lib");
const st = require(path.join(lib, "standings"));
const news = require(path.join(lib, "news"));
const { fixtureLists } = require(path.join(lib, "fixtures"));
const { DetailStore, newsLeagueOf } = require(path.join(lib, "store"));
const espn = require(path.join(ROOT, "modules", "MMM-TeamSchedule", "lib", "espn"));
const mmConfig = require(path.join(ROOT, "config", "config.js"));

const D = path.join(__dirname, "fixtures", "espn", "detail");
const fxd = (n) => JSON.parse(fs.readFileSync(path.join(D, `${n}.json`), "utf8"));
const fxs = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "espn", `${n}.json`), "utf8"));
const quiet = { warn () {}, error () {}, log () {} };
const NOW = new Date("2026-12-06T19:00:00Z"); // 2 PM ET, when the captures were taken

const detailCfg = mmConfig.modules.find((m) => m.module === "MMM-TeamDetail");
const TEAMS = Object.fromEntries(detailCfg.config.teams.map((t) => [t.id, t]));
const MUFC = TEAMS["360"]; const HEAT = TEAMS["14"]; const CANES = TEAMS["2390"]; const FINS = TEAMS["15"];

// ------------------------------------------------------------------ standings
test("standings URLs come from config (sport + league + params)", () => {
	assert.equal(st.standingsUrl("soccer", MUFC.standings[1]), "https://site.api.espn.com/apis/v2/sports/soccer/uefa.champions/standings");
	assert.equal(st.standingsUrl("football", FINS.standings[0]), "https://site.api.espn.com/apis/v2/sports/football/nfl/standings?level=3");
	assert.equal(st.standingsUrl("football", CANES.standings[0]), "https://site.api.espn.com/apis/v2/sports/football/college-football/standings?group=1");
});

test("Premier League (real): sorted by rank, 7 rows around Man Utd, soccer columns", () => {
	const t = st.buildTable(fxd("standings_eng.1_2026-12-06"), MUFC, MUFC.standings[0]);
	assert.equal(t.summary, "19th in Premier League · 11 pts");
	assert.deepEqual(t.columns, ["P", "W-D-L", "GD", "Pts"]);
	assert.equal(t.rows.length, 7);
	assert.deepEqual(t.rows.map((r) => r.pos), [14, 15, 16, 17, 18, 19, 20], "window shifts up when the team is near the bottom");
	const us = t.rows.find((r) => r.us);
	assert.deepEqual([us.name, ...us.cells], ["Man Utd", "14", "2-5-7", "-12", "11"]);
});

test("Champions League league phase (real): the toggle's second table", () => {
	const t = st.buildTable(fxd("standings_uefa.champions_2026-12-06"), MUFC, MUFC.standings[1]);
	assert.equal(t.summary, "19th in Champions League · 7 pts");
	assert.equal(t.group, "League Phase");
	assert.equal(t.rows[3].us, true, "centred");
});

test("NBA East (real): unsorted ESPN entries sorted by playoff seed", () => {
	const t = st.buildTable(fxd("standings_nba_2026-12-06"), HEAT, HEAT.standings[0]);
	assert.equal(t.group, "Eastern Conference");
	assert.equal(t.summary, "2nd in East · 14-7");
	assert.deepEqual(t.rows.map((r) => r.name).slice(0, 3), ["76ers", "Heat", "Celtics"]);
	assert.deepEqual(t.columns, ["W-L", "PCT", "GB", "L10", "Strk"]);
	assert.deepEqual(t.rows[1].cells, ["14-7", ".667", "2.5", "9-1", "W4"]);
});

test("NFL (real, level=3): the division that contains the team, plus conference seed", () => {
	const t = st.buildTable(fxd("standings_nfl_level3_2026-12-06"), FINS, FINS.standings[0]);
	assert.equal(t.group, "AFC East");
	assert.deepEqual(t.rows.map((r) => r.name), ["Bills", "Patriots", "Jets", "Dolphins"]);
	assert.equal(t.summary, "4th in AFC East · 1-10 · conference seed 14");
});

test("College football (real ACC) + AP/CFP polls", () => {
	const t = st.buildTable(fxd("standings_cfb_group1_2026-12-06"), CANES, CANES.standings[0]);
	assert.equal(t.summary, "2nd in ACC · 11-2");
	assert.deepEqual(t.columns, ["Conf", "Overall", "Strk"]);
	assert.deepEqual(t.rows[1].cells, ["9-0", "11-2", "L1"], "conference record from the 'vs. Conf.' split, not the home/away copies");
	assert.deepEqual(st.pollRanks(fxd("rankings_cfb_2026-12-06"), "2390"), { CFP: 7, AP: 6 });
	assert.deepEqual(st.pollRanks(fxd("rankings_cfb_2026-12-06"), "99999"), {}, "unranked");
});

test("standings: team missing (off-season, relegated, out of Europe) → null, never a crash", () => {
	assert.equal(st.buildTable(fxd("standings_eng.1_2026-12-06"), { id: "99999", sport: "soccer" }, { label: "PL", league: "eng.1" }), null);
	assert.equal(st.buildTable({}, MUFC, MUFC.standings[0]), null);
	assert.equal(st.ordinal(1), "1st"); assert.equal(st.ordinal(12), "12th"); assert.equal(st.ordinal(22), "22nd"); assert.equal(st.ordinal(113), "113th");
});

// ------------------------------------------------------------------ headlines
test("headlines (real): league-wide NFL/CFB stories filtered to the team; videos skipped; newest first", () => {
	const canes = news.pickHeadlines(fxd("news_cfb_2390_2026-12-06"), "2390", { keywords: ["Canes", "Miami Hurricanes", "Miami", "Hurricanes"] });
	assert.equal(canes.length, 6);
	assert.ok(canes.every((h) => /Miami|Hurricanes|Canes/.test(h.headline)), canes.map((h) => h.headline).join("\n"));
	assert.ok(!canes.some((h) => /full bracket predictions/.test(h.headline)), "generic CFP story (tagged with every team) dropped");
	const fins = news.pickHeadlines(fxd("news_nfl_15_2026-12-06"), "15", { keywords: ["Dolphins"] });
	assert.ok(fins.every((h) => /Dolphins/.test(h.headline)));
	assert.ok(!fins.some((h) => /good and the bad/.test(h.headline)), "Media (video) skipped");
	for (let i = 1; i < fins.length; i++) assert.ok(Date.parse(fins[i - 1].published) >= Date.parse(fins[i].published));
	const mufc = news.pickHeadlines(fxd("news_eng.1_360_2026-12-06"), "360", { keywords: ["Man Utd"] });
	assert.match(mufc[0].headline, /Pochettino/);
	assert.equal(news.pickHeadlines({}, "1").length, 0);
});

test("headline age text", () => {
	assert.equal(news.age("2026-12-06T18:30:00Z", NOW), "30m ago");
	assert.equal(news.age("2026-12-06T16:00:00Z", NOW), "3h ago");
	assert.equal(news.age("2026-12-03T19:00:00Z", NOW), "3d ago");
	assert.equal(news.age("bad", NOW), "");
});

test("news league: soccer 'all' uses the first table's league (ESPN has no 'all' news)", () => {
	assert.equal(newsLeagueOf(MUFC), "eng.1");
	assert.equal(newsLeagueOf(HEAT), "nba");
	assert.equal(newsLeagueOf({ ...MUFC, newsLeague: "uefa.champions" }), "uefa.champions");
});

// ------------------------------------------------------------------ fixtures
test("last 5 / next 5 from the real Heat schedule; short labels", () => {
	const events = espn.mergeEvents([fxs("heat_regular_2026-11-30")], "14");
	const now = new Date("2026-11-30T15:00:00Z");
	const fx = fixtureLists(events, HEAT, now, { count: 5, labelShort: detailCfg.config.labelShort || [["^NBA Cup.*$", "NBA Cup"]] });
	assert.equal(fx.last.length, 5);
	assert.equal(fx.next.length, 5);
	assert.match(fx.last[0].opponent, /Cavaliers/, "most recent first");
	assert.match(fx.next[0].when, /Tomorrow|Today|Tue/);
	assert.equal(fx.message, null);
});

test("off-season: no upcoming games → message, last results still shown", () => {
	const events = espn.mergeEvents([fxs("dolphins_regular_2026-11-30")], "15");
	const fx = fixtureLists(events, FINS, new Date("2027-03-01T12:00:00Z"), {});
	assert.equal(fx.next.length, 0);
	assert.equal(fx.last.length, 5);
	assert.equal(fx.message, "Season over · next game TBD");
	assert.equal(fixtureLists([], FINS, NOW, {}).message, "No games scheduled");
});

test("postseason labels carry through and shorten (bowl/playoff notes)", () => {
	const events = espn.mergeEvents([fxs("canes_regular_2025"), fxs("canes_postseason_2025")], "2390");
	const fx = fixtureLists(events, CANES, new Date("2026-02-01T12:00:00Z"), { labelShort: [["^CFP ", ""], [" Championship$", " Champ."]] });
	assert.ok(fx.last.some((r) => /Fiesta|Cotton|Natl|National/.test(r.competition)), fx.last.map((r) => r.competition).join(" | "));
	assert.ok(!fx.last.some((r) => /^CFP /.test(r.competition)));
});

// ------------------------------------------------------------------ store
const CFG = {
	teams: Object.values(TEAMS), timeZone: "America/New_York", standingsRows: 7, fixtureCount: 5, newsCount: 6, newsMaxTeams: 3,
	showPolls: true, competitionNames: {}, labelShort: [], staleAfter: 3 * 3600e3, requestTimeout: 1000
};

/** Routes ESPN URLs to the real captures; `fail` = regexes that answer 503. */
function mockFetch ({ fail = [], calls = [] } = {}) {
	return async (url) => {
		calls.push(url);
		if (fail.some((r) => r.test(url))) return { ok: false, status: 503, json: async () => ({}) };
		let body = { events: [] };
		if (/eng\.1\/standings/.test(url)) body = fxd("standings_eng.1_2026-12-06");
		else if (/uefa\.champions\/standings/.test(url)) body = fxd("standings_uefa.champions_2026-12-06");
		else if (/college-football\/standings/.test(url)) body = fxd("standings_cfb_group1_2026-12-06");
		else if (/nfl\/standings/.test(url)) body = fxd("standings_nfl_level3_2026-12-06");
		else if (/nba\/standings/.test(url)) body = fxd("standings_nba_2026-12-06");
		else if (/rankings/.test(url)) body = fxd("rankings_cfb_2026-12-06");
		else if (/college-football\/news/.test(url)) body = fxd("news_cfb_2390_2026-12-06");
		else if (/eng\.1\/news/.test(url)) body = fxd("news_eng.1_360_2026-12-06");
		else if (/soccer\/all\/teams\/360\/schedule\?fixture/.test(url)) body = fxs("manutd_fixtures_2026-11-30");
		else if (/soccer\/all\/teams\/360\/schedule/.test(url)) body = fxs("manutd_results_2026-11-30");
		else if (/college-football\/teams\/2390\/schedule\?seasontype=2/.test(url)) body = fxs("canes_regular_2026-11-30");
		return { ok: true, status: 200, json: async () => structuredClone(body) };
	};
}

test("store: full refresh → panel view with table, toggle choice, polls, fixtures, headlines", async () => {
	const calls = [];
	const s = new DetailStore(CFG, { fetchImpl: mockFetch({ calls }), log: quiet });
	await s.refresh("360", NOW);
	const pl = s.view("360", 0, NOW);
	assert.equal(pl.table.label, "Premier League");
	assert.deepEqual(pl.tableLabels, ["Premier League", "Champions League"]);
	assert.equal(s.view("360", 1, NOW).table.label, "Champions League");
	assert.equal(s.view("360", 7, NOW).choice, 0, "out-of-range choice falls back");
	assert.equal(pl.stale, false);
	assert.ok(pl.last.length > 0 && pl.next.length > 0);
	assert.ok(pl.news.length > 0 && pl.news[0].age.endsWith("ago"));
	assert.ok(calls.some((u) => /eng\.1\/news\?team=360/.test(u)));

	await s.refresh("2390", NOW);
	assert.match(s.view("2390", 0, NOW).summary, /2nd in ACC · 11-2 · CFP #7 · AP #6/);
});

test("store: a failing part keeps its last good data and marks the panel stale; disk cache survives restart", async () => {
	const cacheFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "td-")), "c.json");
	const s = new DetailStore(CFG, { fetchImpl: mockFetch(), cacheFile, log: quiet });
	await s.refresh("360", NOW);
	const before = s.view("360", 0, NOW);
	const later = new Date(NOW.getTime() + 3600e3);
	const s2 = new DetailStore(CFG, { fetchImpl: mockFetch({ fail: [/standings/, /news/] }), cacheFile, log: quiet });
	assert.equal(s2.view("360", 0, NOW).table.label, "Premier League", "cache shows immediately after a reboot");
	await s2.refresh("360", later);
	const after = s2.view("360", 0, later);
	assert.equal(after.stale, true);
	assert.deepEqual(after.table, before.table, "table kept");
	assert.equal(after.news.length, before.news.length, "headlines kept");
	const s3 = new DetailStore(CFG, { fetchImpl: mockFetch({ fail: [/./] }), log: quiet });
	await s3.refresh("14", NOW);
	const v = s3.view("14", 0, NOW);
	assert.equal(v.table, null);
	assert.match(v.tableMessage, /unavailable/);
	assert.equal(v.message, "Schedule unavailable");
	assert.deepEqual(v.news, []);
});

test("store: team not in its table (e.g. out of Europe next season) shows a message, not a blank", async () => {
	const cfg = { ...CFG, teams: [{ ...MUFC, id: "99999" }] };
	const s = new DetailStore(cfg, { fetchImpl: mockFetch(), log: quiet });
	await s.refresh("99999", NOW);
	assert.equal(s.view("99999", 1, NOW).tableMessage, "Not in the Champions League table right now");
});

test("store: concurrent opens share one request set; unknown team ignored", async () => {
	const calls = [];
	const s = new DetailStore(CFG, { fetchImpl: mockFetch({ calls }), log: quiet });
	await Promise.all([s.refresh("14", NOW), s.refresh("14", NOW)]);
	assert.equal(calls.filter((u) => /nba\/standings/.test(u)).length, 1);
	await s.refresh("nope", NOW);
	assert.equal(s.view("nope"), null);
	assert.equal(s.needsRefresh("14", NOW, 600e3), false);
	assert.equal(s.needsRefresh("14", new Date(NOW.getTime() + 601e3), 600e3), true);
});

// ------------------------------------------------------------------ module/config wiring
test("config: panel in the bottom band, shares TEAMS, hides modules that exist; renderer uses textContent only", () => {
	const names = mmConfig.modules.map((m) => m.module);
	assert.equal(detailCfg.position, "bottom_bar");
	const ts = mmConfig.modules.find((m) => m.module === "MMM-TeamSchedule");
	assert.equal(detailCfg.config.teams, ts.config.teams, "one TEAMS list");
	const src = fs.readFileSync(path.join(ROOT, "modules", "MMM-TeamDetail", "MMM-TeamDetail.js"), "utf8");
	const hide = /hideWhileOpen: (\[[^\]]*\])/.exec(src)[1];
	for (const m of JSON.parse(hide)) assert.ok(names.includes(m), m);
	assert.doesNotMatch(src, /innerHTML|insertAdjacentHTML/);
	assert.match(src, /hide\(400, \(\) => \{/, "MagicMirror's hide(speed, callback, options) signature");
	for (const t of detailCfg.config.teams) assert.ok(t.standings && t.standings.length, `${t.name} has a standings table`);
});
