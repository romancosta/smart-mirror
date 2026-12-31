// MMM-TeamSchedule tests — driven by real ESPN responses captured in Phase 0 (tests/fixtures/espn).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const lib = path.join(__dirname, "..", "modules", "MMM-TeamSchedule", "lib");
const espn = require(path.join(lib, "espn"));
const sum = require(path.join(lib, "summarize"));
const { TeamStore } = require(path.join(lib, "store"));
const mmConfig = require(path.join(__dirname, "..", "config", "config.js"));

const FX = path.join(__dirname, "fixtures", "espn");
const fx = (name) => JSON.parse(fs.readFileSync(path.join(FX, `${name}.json`), "utf8"));
const EMPTY = { events: [] };

const TEAMS = {
	manutd: { name: "Man Utd", sport: "soccer", league: "all", id: "360" },
	heat: { name: "Heat", sport: "basketball", league: "nba", id: "14" },
	canes: { name: "Canes", sport: "football", league: "college-football", id: "2390" },
	dolphins: { name: "Dolphins", sport: "football", league: "nfl", id: "15" }
};
const OPTS = { timeZone: "America/New_York" };

/** fetch() stand-in: routes URLs to fixtures via a predicate list. Unmatched → empty schedule (200). */
function mockFetch (routes, calls = []) {
	return async (url) => {
		calls.push(url);
		for (const [re, body] of routes) {
			if (re.test(url)) {
				if (body instanceof Error) throw body;
				return { ok: true, status: 200, json: async () => structuredClone(body) };
			}
		}
		return { ok: true, status: 200, json: async () => ({ events: [] }) };
	};
}

/**
 * Fixtures are snapshots taken after the fact, so every game in them is final. To ask "what would the mirror
 * show at time T", rewind games after T to how ESPN lists them before they're played (scheduled, no score).
 */
function asOf (events, now) {
	const t = new Date(now).getTime();
	return events.map((e) => (new Date(e.date).getTime() <= t ? e : {
		...e, state: "pre", completed: false, statusName: "STATUS_SCHEDULED", usScore: null, themScore: null, usWinner: false, themWinner: false
	}));
}
const summarizeFrom = (team, files, now) => sum.summarizeTeam(team, asOf(espn.mergeEvents(files.map(fx), team.id), now), new Date(now), OPTS);

// ---------------------------------------------------------------- URLs
test("buildUrls: soccer 'all' = results + fixtures; US leagues request every season type", () => {
	assert.deepEqual(espn.buildUrls(TEAMS.manutd), [
		"https://site.api.espn.com/apis/site/v2/sports/soccer/all/teams/360/schedule",
		"https://site.api.espn.com/apis/site/v2/sports/soccer/all/teams/360/schedule?fixture=true"
	]);
	assert.deepEqual(espn.buildUrls(TEAMS.heat).map((u) => u.split("?")[1]), ["seasontype=1", "seasontype=2", "seasontype=3", "seasontype=5"]);
	assert.deepEqual(espn.buildUrls(TEAMS.canes).map((u) => u.split("?")[1]), ["seasontype=2", "seasontype=3"]);
	assert.deepEqual(espn.buildUrls(TEAMS.dolphins, { season: 2027 }).map((u) => u.split("?")[1]), ["seasontype=1&season=2027", "seasontype=2&season=2027", "seasontype=3&season=2027"]);
});

// ---------------------------------------------------------------- current season (live data from 2026-11-30)
const NOW = "2026-11-30T14:00:00Z"; // Mon 9:00 AM ET

test("Man Utd: all competitions merged; last = PL loss, next = PL away; UCL appears in schedule", () => {
	const events = espn.mergeEvents([fx("manutd_results_2026-11-30"), fx("manutd_fixtures_2026-11-30")], "360");
	const leagues = new Set(events.map((e) => e.league));
	for (const l of ["Premier League", "UEFA Champions League", "Carabao Cup", "Club Friendly"]) assert.ok(leagues.has(l), l);
	const row = sum.summarizeTeam(TEAMS.manutd, events, new Date(NOW), OPTS);
	assert.deepEqual(row.last, { result: "L", score: "0–4", opponent: "vs Brentford", when: "Sat 11/28", competition: "Premier League" });
	assert.deepEqual(row.next, { opponent: "@ Newcastle", when: "Wed 12/2 3:15 PM", competition: "Premier League" });
	// After the Newcastle game, the next one is the Champions League home game.
	const later = sum.pickGames(asOf(events, "2026-12-06T12:00:00Z"), new Date("2026-12-06T12:00:00Z"));
	assert.equal(later.next.league, "UEFA Champions League");
	assert.equal(sum.opponentText(later.next), "vs RB Leipzig");
});

test("soccer draws read D", () => {
	const ev = espn.mergeEvents([fx("manutd_results_2026-11-30")], "360").find((e) => e.date.startsWith("2026-10-10"));
	assert.equal(sum.resultLetter(ev, TEAMS.manutd), "D");
});

test("Heat: away win yesterday, home game tomorrow night", () => {
	const row = summarizeFrom(TEAMS.heat, ["heat_preseason_2026-11-30", "heat_regular_2026-11-30", "heat_postseason_empty_2026-11-30"], NOW);
	assert.equal(row.last.result, "W");
	assert.equal(row.last.score, "124–119");
	assert.equal(row.last.opponent, "@ Cavaliers");
	assert.equal(row.last.when, "Yesterday");
	assert.equal(row.last.competition, "NBA");
	assert.deepEqual(row.next, { opponent: "vs Hawks", when: "Tomorrow 7:30 PM", competition: "NBA" });
});

test("Canes: conference title game uses ESPN note + opponent rank, neutral site reads 'vs'", () => {
	const row = summarizeFrom(TEAMS.canes, ["canes_regular_2026-11-30"], NOW);
	assert.equal(row.last.result, "W");
	assert.equal(row.last.score, "45–11");
	assert.equal(row.next.competition, "ACC Championship");
	assert.match(row.next.opponent, /^vs (#\d+ )?Wake Forest$/);
	assert.equal(row.next.when, "Sat 12/5 12:00 PM");
});

test("Dolphins: home loss, next road game with NFL week label", () => {
	const row = summarizeFrom(TEAMS.dolphins, ["dolphins_regular_2026-11-30"], NOW);
	assert.deepEqual(row.last, { result: "L", score: "12–23", opponent: "vs Jets", when: "Yesterday", competition: "NFL · Week 12" });
	assert.deepEqual(row.next, { opponent: "@ Broncos", when: "Sun 12/6 4:05 PM", competition: "NFL · Week 13" });
});

// ---------------------------------------------------------------- postseason
test("CFP: regular season ends → next is a playoff game; mid-playoff shows round + bowl", () => {
	const files = ["canes_regular_2025", "canes_postseason_2025"];
	const dec = summarizeFrom(TEAMS.canes, files, "2025-12-10T15:00:00Z");
	assert.match(dec.next.competition, /^CFP /);
	const jan = summarizeFrom(TEAMS.canes, files, "2026-01-05T15:00:00Z");
	assert.equal(jan.last.result, "W");
	assert.equal(jan.last.score, "24–14");
	assert.equal(jan.last.competition, "CFP Quarterfinal · Goodyear Cotton Bowl Classic");
	assert.equal(jan.next.competition, "CFP Semifinal · Vrbo Fiesta Bowl");
	assert.match(jan.next.opponent, /^vs /, "bowl games are neutral site");
	const final = summarizeFrom(TEAMS.canes, files, "2026-01-21T15:00:00Z");
	assert.equal(final.last.result, "L");
	assert.equal(final.last.competition, "CFP National Championship", "'Presented by …' sponsor text is stripped");
	assert.equal(final.next, null);
	assert.equal(final.message, "Season over · next game TBD");
});

test("NBA play-in then playoffs", () => {
	const files = ["heat_playin_2025", "heat_postseason_2025"];
	const playin = summarizeFrom(TEAMS.heat, files, "2025-04-17T12:00:00Z");
	assert.equal(playin.last.result, "W");
	assert.equal(playin.last.opponent, "@ Bulls");
	assert.equal(playin.last.competition, "Play-In · East - 9th Place vs 10th Place");
	assert.equal(playin.next.competition, "Play-In · East - 8th Seed Game");
	const r1 = summarizeFrom(TEAMS.heat, files, "2025-04-27T12:00:00Z");
	assert.equal(r1.last.competition, "East 1st Round - Game 3");
	assert.equal(r1.last.score, "87–124");
	assert.equal(r1.next.competition, "East 1st Round - Game 4");
});

test("NFL: regular season over → Wild Card next, labelled from the ESPN note", () => {
	const row = summarizeFrom(TEAMS.dolphins, ["dolphins_regular_2023", "dolphins_postseason_2023"], "2024-01-10T15:00:00Z");
	assert.equal(row.last.competition, "NFL · Week 18");
	assert.equal(row.next.opponent, "@ Chiefs");
	assert.equal(row.next.competition, "AFC Wild Card");
});

// ---------------------------------------------------------------- off-season / bye
test("off-season: nothing upcoming → probes next season once, then shows 'Season over'", async () => {
	const calls = [];
	const fetchImpl = mockFetch([
		[/season=2027/, EMPTY],
		[/nba\/teams\/14\/schedule\?seasontype=2$/, fx("heat_regular_2026")],
		[/nba\/teams\/14\/schedule\?seasontype=5$/, fx("heat_playin_2026")]
	], calls);
	const now = new Date("2026-07-01T15:00:00Z");
	const { events, probedNextSeason } = await espn.fetchTeamEvents(TEAMS.heat, { fetchImpl, now });
	assert.equal(probedNextSeason, true);
	assert.equal(calls.filter((u) => u.includes("season=2027")).length, 4);
	const row = sum.summarizeTeam(TEAMS.heat, events, now, OPTS);
	assert.equal(row.last.competition, "Play-In · East - 9th Place vs 10th Place");
	assert.equal(row.last.result, "L");
	assert.equal(row.last.when, "Tue 4/14");
	assert.equal(row.next, null);
	assert.equal(row.message, "Season over · next game TBD");
});

test("off-season: next season's schedule is used once ESPN publishes it", async () => {
	// Build a "next season" by shifting 2023 dates forward one year.
	const shifted = fx("dolphins_regular_2023");
	for (const e of shifted.events) {
		e.date = new Date(new Date(e.date).getTime() + 364 * 86400e3).toISOString();
		e.id = `n${e.id}`;
		e.competitions[0].status.type = { name: "STATUS_SCHEDULED", state: "pre", completed: false };
	}
	const fetch2 = mockFetch([[/season=2024/, shifted], [/seasontype=2$/, fx("dolphins_regular_2023")]]);
	const now = new Date("2024-06-01T12:00:00Z");
	const { events } = await espn.fetchTeamEvents(TEAMS.dolphins, { fetchImpl: fetch2, now });
	const row = sum.summarizeTeam(TEAMS.dolphins, events, now, OPTS);
	assert.ok(row.next, "next season's first game shown");
	assert.equal(row.message, null);
});

test("isOffseason: from the last game until 7 days before the next one", () => {
	const off = (team, events, now) => sum.isOffseason(team, asOf(events, now), new Date(now));
	const canes = espn.mergeEvents([fx("canes_regular_2025"), fx("canes_postseason_2025")], "2390");
	assert.equal(off(TEAMS.canes, canes, "2025-12-10T15:00:00Z"), false, "waiting for the playoff");
	assert.equal(off(TEAMS.canes, canes, "2026-01-20T12:00:00Z"), true, "playoff loss");
	const opener = synth({ id: "n", date: "2026-09-05T16:00:00Z" });
	assert.equal(off(TEAMS.canes, [...canes, opener], "2026-08-29T15:59:00Z"), true);
	assert.equal(off(TEAMS.canes, [...canes, opener], "2026-08-29T16:00:00Z"), false);

	const regular = espn.mergeEvents([fx("canes_regular_2025")], "2390");
	const end = new Date(regular.at(-1).date).getTime();
	assert.equal(off(TEAMS.canes, regular, end + 9 * 86400e3), false, "bowl not announced yet");
	assert.equal(off(TEAMS.canes, regular, end + 11 * 86400e3), true, "no bowl");

	const game = (id, date, over) => synth({ id, date, state: "post", completed: true, usScore: "90", themScore: "100", themWinner: true, seasonTypeId: 3, ...over });
	const series = [game("1", "2026-04-20T00:00:00Z"), synth({ id: "2", date: "2026-04-22T00:00:00Z", seasonTypeId: 3 })];
	assert.equal(sum.isOffseason(TEAMS.heat, series, new Date("2026-04-21T00:00:00Z")), false, "series goes on");
	assert.equal(sum.isOffseason(TEAMS.heat, [synth({ state: "in" })], new Date("2026-12-01T01:00:00Z")), false, "live");
});

test("isOffseason: never during the 2026-27 season so far", () => {
	const files = { manutd: ["manutd_results_2026-11-30", "manutd_fixtures_2026-11-30"], heat: ["heat_preseason_2026-11-30", "heat_regular_2026-11-30"], canes: ["canes_regular_2026-11-30"], dolphins: ["dolphins_regular_2026-11-30"] };
	for (const [k, names] of Object.entries(files)) {
		const events = espn.mergeEvents(names.map(fx), TEAMS[k].id);
		for (let t = new Date(events[0].date).getTime(); t < new Date("2026-12-05T00:00:00Z").getTime(); t += 86400e3) {
			assert.equal(sum.isOffseason(TEAMS[k], asOf(events, t), new Date(t)), false, `${k} ${new Date(t).toISOString()}`);
		}
	}
});

test("bye week: the next game is simply 2 weeks out (no special state needed)", () => {
	const fixture = fx("dolphins_regular_2026-11-30");
	assert.equal(fixture.byeWeek, 6);
	const all = espn.mergeEvents([fixture], "15");
	const wk5raw = all.find((e) => e.week === "Week 5");
	const events = asOf(all, new Date(new Date(wk5raw.date).getTime() + 86400e3));
	const wk5 = events.find((e) => e.week === "Week 5");
	const row = sum.summarizeTeam(TEAMS.dolphins, events, new Date(new Date(wk5.date).getTime() + 86400e3), OPTS);
	assert.equal(row.last.competition, "NFL · Week 5");
	assert.equal(row.next.competition, "NFL · Week 7");
});

// ---------------------------------------------------------------- edge cases
function synth (over = {}) {
	return {
		id: "x", date: "2026-12-01T00:30:00Z", timeValid: true, state: "pre", completed: false, statusName: "STATUS_SCHEDULED",
		statusDetail: "", homeAway: "home", neutral: false, usScore: null, themScore: null, usWinner: false, themWinner: false,
		opponent: { shortDisplayName: "Hawks", abbreviation: "ATL", rank: null }, league: null, seasonTypeId: 2, seasonTypeName: "Regular Season",
		week: null, note: null, ...over
	};
}

test("friendlies can be excluded per team", () => {
	const events = [
		synth({ id: "a", date: "2026-08-15T14:45:00Z", state: "post", completed: true, usScore: "2", themScore: "4", themWinner: true, league: "Club Friendly" }),
		synth({ id: "b", date: "2026-08-22T11:30:00Z", homeAway: "away", league: "Premier League" })
	];
	const now = new Date("2026-08-20T12:00:00Z");
	assert.equal(sum.summarizeTeam(TEAMS.manutd, events, now, OPTS).last.competition, "Club Friendly");
	const strict = sum.summarizeTeam({ ...TEAMS.manutd, includeFriendlies: false }, events, now, OPTS);
	assert.equal(strict.last, null);
	assert.equal(strict.next.competition, "Premier League");
});

test("postponed games are skipped; TBD kickoff times say TBD", () => {
	const events = [
		synth({ id: "p", date: "2026-12-01T00:30:00Z", statusName: "STATUS_POSTPONED", state: "post" }),
		synth({ id: "q", date: "2026-12-05T17:00:00Z", timeValid: false })
	];
	const row = sum.summarizeTeam(TEAMS.heat, events, new Date(NOW), OPTS);
	assert.equal(row.next.when, "Sat 12/5 TBD");
});

test("live game shows score + clock and triggers fast polling", () => {
	const events = [synth({ state: "in", usScore: "54", themScore: "48", statusDetail: "6:12 - 3rd" })];
	const now = new Date("2026-12-01T01:30:00Z");
	const row = sum.summarizeTeam(TEAMS.heat, events, now, OPTS);
	assert.deepEqual(row.live, { score: "54–48", opponent: "vs Hawks", detail: "6:12 - 3rd", competition: "NBA" });
	assert.equal(row.message, null);
	assert.equal(sum.isGameTime(events, now), true);
	assert.equal(sum.isGameTime([synth()], new Date("2026-11-30T12:00:00Z")), false);
});

// ---------------------------------------------------------------- fail soft
const STORE_CFG = { teams: [TEAMS.heat], timeZone: "America/New_York", updateInterval: 900e3, liveUpdateInterval: 120e3, liveWindow: 1800e3, staleAfter: 3600e3, requestTimeout: 1000 };
const quiet = { warn () {}, error () {}, log () {} };

test("fail soft: a failed refresh keeps last-good data and marks it stale", async () => {
	let fail = false;
	const good = mockFetch([[/seasontype=2/, fx("heat_regular_2026-11-30")]]);
	const fetchImpl = async (u) => { if (fail) throw new Error("ECONNRESET"); return good(u); };
	const store = new TeamStore(STORE_CFG, { fetchImpl, log: quiet });
	await store.refreshAll(new Date(NOW));
	let [row] = store.rows(new Date(NOW));
	assert.equal(row.stale, false);
	assert.equal(row.last.score, "124–119");
	fail = true;
	await store.refreshAll(new Date("2026-11-30T14:15:00Z"));
	[row] = store.rows(new Date("2026-11-30T14:15:00Z"));
	assert.equal(row.stale, true);
	assert.equal(row.last.score, "124–119", "data still shown");
});

test("fail soft: HTTP errors count as failures; first-ever failure shows a retry message, not a blank", async () => {
	const fetchImpl = async () => ({ ok: false, status: 503, json: async () => ({}) });
	const store = new TeamStore(STORE_CFG, { fetchImpl, log: quiet });
	await store.refreshAll(new Date(NOW));
	const [row] = store.rows(new Date(NOW));
	assert.equal(row.stale, true);
	assert.equal(row.message, "Unavailable — retrying");
});

test("stale after staleAfter even without an error; disk cache survives restart and starts stale", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ts-"));
	const cacheFile = path.join(dir, "c.json");
	const fetchImpl = mockFetch([[/seasontype=2/, fx("heat_regular_2026-11-30")]]);
	const store = new TeamStore(STORE_CFG, { fetchImpl, cacheFile, log: quiet });
	await store.refreshAll(new Date(NOW));
	assert.equal(store.rows(new Date("2026-11-30T16:00:00Z"))[0].stale, true);
	const reborn = new TeamStore(STORE_CFG, { fetchImpl, cacheFile, log: quiet });
	const [row] = reborn.rows(new Date(NOW));
	assert.equal(row.stale, true);
	assert.equal(row.last.score, "124–119");
	fs.rmSync(dir, { recursive: true });
});

test("polls faster around game time", async () => {
	const store = new TeamStore(STORE_CFG, { fetchImpl: mockFetch([[/seasontype=2/, fx("heat_regular_2026-11-30")]]), log: quiet });
	await store.refreshAll(new Date(NOW));
	assert.equal(store.nextDelay(new Date(NOW)), 900e3);
	assert.equal(store.nextDelay(new Date("2026-12-02T00:15:00Z")), 120e3);
});

// ---------------------------------------------------------------- config wiring
test("config: the four teams with verified ESPN ids, friendlies on for Man Utd", () => {
	const m = mmConfig.modules.find((x) => x.module === "MMM-TeamSchedule");
	assert.ok(m, "module configured");
	const ids = m.config.teams.map((t) => `${t.sport}/${t.league}/${t.id}`);
	assert.deepEqual(ids, ["soccer/all/360", "basketball/nba/14", "football/college-football/2390", "football/nfl/15"]);
	assert.equal(m.config.teams[0].includeFriendlies, true);
	assert.equal(m.config.timeZone, "America/New_York");
});

// ---------------------------------------------------------------- live scores (schedule endpoint has none)
function rawGame ({ id = "9001", date = "2026-12-11T00:30:00Z", state = "in", detail = "2:29 - 3rd", usScore = null, themScore = null, league } = {}) {
	return {
		id, date, league,
		competitions: [{
			status: { period: 3, displayClock: "2:29", type: { state, completed: state === "post", name: "STATUS_IN_PROGRESS", shortDetail: detail } },
			competitors: [
				{ homeAway: "home", team: { id: "14", abbreviation: "MIA", displayName: "Miami Heat" }, score: usScore },
				{ homeAway: "away", team: { id: "5", abbreviation: "CLE", displayName: "Cleveland Cavaliers", shortDisplayName: "Cavaliers" }, score: themScore }
			]
		}]
	};
}
function summaryOf ({ us = "101", them = "63", detail = "41.2 - 3rd", state = "in", period = 3 } = {}) {
	return { header: { competitions: [{
		status: { period, displayClock: "41.2", type: { state, completed: state === "post", name: "STATUS_IN_PROGRESS", shortDetail: detail } },
		competitors: [
			{ id: "14", team: { id: "14" }, score: us, winner: state === "post" ? Number(us) > Number(them) : undefined },
			{ id: "5", team: { id: "5" }, score: them }
		]
	}] } };
}

test("live game: score comes from the game summary, not the schedule's empty score", async () => {
	const calls = [];
	const fetchImpl = mockFetch([
		[/summary\?event=9001/, summaryOf()],
		[/seasontype=2/, { events: [rawGame()] }]
	], calls);
	const now = new Date("2026-12-11T02:20:00Z");
	const { events } = await espn.fetchTeamEvents(TEAMS.heat, { fetchImpl, now });
	const ev = events.find((e) => e.id === "9001");
	assert.equal(ev.usScore, "101");
	assert.equal(ev.themScore, "63");
	assert.equal(ev.statusDetail, "41.2 - 3rd");
	assert.equal(ev.clock, 41.2);
	assert.ok(calls.some((u) => u.endsWith("/basketball/nba/summary?event=9001")));
	const row = sum.summarizeTeam(TEAMS.heat, events, now, OPTS);
	assert.equal(row.live.score, "101–63");
});

test("live game: a failed summary keeps the schedule's version; finished games with scores skip the lookup", async () => {
	const calls = [];
	const fetchImpl = mockFetch([
		[/summary/, new Error("boom")],
		[/seasontype=2/, { events: [rawGame(), rawGame({ id: "9000", date: "2026-12-08T00:30:00Z", state: "post", detail: "Final", usScore: "110", themScore: "138" })] }]
	], calls);
	const now = new Date("2026-12-11T02:20:00Z");
	const { events } = await espn.fetchTeamEvents(TEAMS.heat, { fetchImpl, now });
	assert.equal(events.find((e) => e.id === "9001").statusDetail, "2:29 - 3rd");
	assert.equal(calls.filter((u) => /summary/.test(u)).length, 1);
});

test("live game: soccer 'all' looks up the summary under the game's own competition", async () => {
	const calls = [];
	const soccer = { name: "Man Utd", sport: "soccer", league: "all", id: "14" };
	const fetchImpl = mockFetch([
		[/soccer\/eng\.1\/summary\?event=9001/, summaryOf({ us: "2", them: "1", detail: "67'", period: 2 })],
		[/schedule$/, { events: [rawGame({ league: { abbreviation: "Premier League", slug: "eng.1" } })] }]
	], calls);
	const now = new Date("2026-12-11T01:30:00Z");
	const { events } = await espn.fetchTeamEvents(soccer, { fetchImpl, now });
	assert.equal(events[0].usScore, "2");
	assert.equal(events[0].themScore, "1");
});

test("needsLiveDetail: live, past kickoff still 'pre', or recently final without a score", () => {
	const now = new Date("2026-12-11T02:00:00Z");
	const base = { date: "2026-12-11T00:30:00Z", timeValid: true, usScore: null, themScore: null };
	assert.equal(espn.needsLiveDetail({ ...base, state: "in" }, now), true);
	assert.equal(espn.needsLiveDetail({ ...base, state: "pre" }, now), true);
	assert.equal(espn.needsLiveDetail({ ...base, state: "pre", date: "2026-12-12T00:30:00Z" }, now), false);
	assert.equal(espn.needsLiveDetail({ ...base, state: "post" }, now), true);
	assert.equal(espn.needsLiveDetail({ ...base, state: "post", usScore: "1", themScore: "2" }, now), false);
});
