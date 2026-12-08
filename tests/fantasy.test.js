// MMM-Fantasy tests: poll windows, runner, store/view, the Python wrapper (against a stand-in fbgm), layout/config.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const lib = path.join(ROOT, "modules", "MMM-Fantasy", "lib");
const sched = require(path.join(lib, "schedule"));
const { runMatchup } = require(path.join(lib, "runner"));
const { FantasyStore, score, pct, record, shortName } = require(path.join(lib, "store"));
const { parseScoreboard, scoreboardUrl } = require(path.join(lib, "scoreboard"));
const mmConfig = require(path.join(ROOT, "config", "config.js"));
const FX = path.join(__dirname, "fixtures", "fantasy");
const STUB = path.join(FX, "stub-matchup.js");
const real = JSON.parse(fs.readFileSync(path.join(FX, "matchup_week7_2026-11-30.json"), "utf8"));
const liveWp = path.join(FX, "matchup_week7_live_winprob_2026-12-02.json");
const W = sched.DEFAULT_WINDOWS;
const TZ = "America/New_York";
const T = (s) => new Date(s);
const quiet = { warn () {}, error () {}, log () {} };

// ------------------------------------------------------------------ poll windows (ET; Dec 2026 = EST, UTC-5)
test("weekday window: Mon-Fri 7 PM to 1 AM ET; the overnight part belongs to the day it started", () => {
	const on = (iso) => sched.inWindowAt(T(iso), W, TZ);
	assert.equal(on("2026-11-30T23:59:00Z"), false, "Mon 6:59 PM");
	assert.equal(on("2026-12-01T00:00:00Z"), true, "Mon 7:00 PM");
	assert.equal(on("2026-12-01T05:59:00Z"), true, "Tue 12:59 AM");
	assert.equal(on("2026-12-01T06:00:00Z"), false, "Tue 1:00 AM");
	assert.equal(on("2026-12-01T15:00:00Z"), false, "Tue 10:00 AM");
	assert.equal(on("2026-12-04T17:00:00Z"), false, "Fri noon: weekday window hasn't started");
	assert.equal(on("2026-12-05T00:00:00Z"), true, "Fri 7:00 PM");
});

test("Friday night runs into Saturday, then Saturday noon-1 AM and Sunday noon-1 AM, ending Monday 1 AM", () => {
	const on = (iso) => sched.inWindowAt(T(iso), W, TZ);
	assert.equal(on("2026-12-05T05:30:00Z"), true, "Sat 12:30 AM (Fri's window)");
	assert.equal(on("2026-12-05T06:00:00Z"), false, "Sat 1:00 AM");
	assert.equal(on("2026-12-05T16:59:00Z"), false, "Sat 11:59 AM");
	assert.equal(on("2026-12-05T17:00:00Z"), true, "Sat noon");
	assert.equal(on("2026-12-06T05:30:00Z"), true, "Sun 12:30 AM (Sat's window)");
	assert.equal(on("2026-12-06T06:00:00Z"), false, "Sun 1:00 AM");
	assert.equal(on("2026-12-06T17:00:00Z"), true, "Sun noon");
	assert.equal(on("2026-12-07T05:59:00Z"), true, "Mon 12:59 AM (Sun's window)");
	assert.equal(on("2026-12-07T06:00:00Z"), false, "Mon 1:00 AM");
	assert.equal(on("2026-12-07T17:00:00Z"), false, "Mon noon: weekdays start at 7 PM");
});

test("tail: keeps polling 15 min after a window closes, to catch final scores", () => {
	const act = (iso) => sched.isActive(T(iso), W, TZ, 15);
	assert.equal(act("2026-12-01T06:10:00Z"), true, "Tue 1:10 AM");
	assert.equal(act("2026-12-01T06:14:00Z"), true);
	assert.equal(act("2026-12-01T06:15:00Z"), false, "Tue 1:15 AM");
	assert.equal(sched.isActive(T("2026-12-01T06:10:00Z"), W, TZ, 0), false);
});

test("DST: windows follow wall-clock time in ET (EDT in July)", () => {
	const on = (iso) => sched.inWindowAt(T(iso), W, TZ);
	assert.equal(on("2027-07-12T22:59:00Z"), false, "Mon 6:59 PM EDT");
	assert.equal(on("2027-07-12T23:00:00Z"), true, "Mon 7:00 PM EDT");
	assert.equal(on("2027-07-13T05:00:00Z"), false, "Tue 1:00 AM EDT");
});

test("custom windows and bad times", () => {
	const only = [{ days: [3], start: "10:00", end: "11:30" }];
	assert.equal(sched.inWindowAt(T("2026-12-02T15:00:00Z"), only, TZ), true, "Wed 10:00 AM");
	assert.equal(sched.inWindowAt(T("2026-12-02T16:30:00Z"), only, TZ), false, "Wed 11:30 AM");
	assert.throws(() => sched.inWindowAt(T("2026-12-02T15:00:00Z"), [{ days: [3], start: "10am", end: "11:30" }], TZ), /bad time/);
});

test("season label: Oct-Dec belong to next year's label (ESPN '2027' = 2026-27)", () => {
	const s = (iso) => sched.seasonFor(T(iso));
	assert.deepEqual([s("2026-11-30T12:00:00Z"), s("2026-10-01T12:00:00Z"), s("2026-09-30T12:00:00Z"), s("2027-06-15T12:00:00Z"), s("2027-10-20T12:00:00Z")], [2027, 2027, 2026, 2027, 2028]);
});

// ------------------------------------------------------------------ runner
const CFG = {
	leagueId: 153490, teamId: 31, season: "auto", fbgmDir: "~/fantasy-basketball-gm", pythonBin: "python3", winProb: false,
	timeZone: TZ, windows: W, tailMinutes: 15, updateInterval: 600e3, idleInterval: 7200e3, retryInterval: 300e3,
	staleFactor: 3, requestTimeout: 5000, command: [process.execPath, STUB]
};
const run = (cfg = {}, mode = "ok", now = T("2026-11-30T20:00:00Z")) =>
	runMatchup({ ...CFG, ...cfg }, { env: { ...process.env, STUB_MODE: mode }, now, seasonFor: sched.seasonFor });

test("runner passes league/team/season (auto) and expands ~", async () => {
	const d = await run();
	assert.equal(d.me.name, "Hollywood Beach Ballers");
	const a = d._args;
	assert.deepEqual([a[0], a[2], a[3], a[4], a[5], a[6], a[7]], ["--fbgm-dir", "--league-id", "153490", "--team-id", "31", "--season", "2027"]);
	assert.equal(a[1], path.join(os.homedir(), "fantasy-basketball-gm"));
	assert.ok(!a.includes("--win-prob"));
	assert.ok((await run({ winProb: true }))._args.includes("--win-prob"));
	assert.equal((await run({ season: 2030 }))._args[7], "2030");
});

test("runner failures: error JSON, crash, garbage, timeout, missing binary", async () => {
	await assert.rejects(run({}, "errjson"), /ESPN returned HTML/);
	await assert.rejects(run({}, "crash"), /exit 3.*Network is unreachable/);
	await assert.rejects(run({}, "garbage"), /unexpected output/);
	await assert.rejects(run({ requestTimeout: 300 }, "hang"), /timed out/);
	await assert.rejects(run({ command: ["definitely-not-a-binary-xyz"] }), /not found/);
});

// ------------------------------------------------------------------ store / display
const storeFor = (over = {}, env = {}) => new FantasyStore({ ...CFG, ...over }, { env: { ...process.env, ...env }, log: quiet });
const MON_7PM = T("2026-12-01T00:00:00Z"); // Mon 7:00 PM ET

test("score/projection formatting: integers plain, halves keep .5, projections rounded, commas", () => {
	assert.deepEqual([score(0), score(412), score(412.5), score(1234)], ["0", "412", "412.5", "1,234"]);
});

test("win probability text never claims certainty", () => {
	assert.deepEqual([0.856, 0.5, 0.874, 0.994, 0.995, 1, 0.006, 0.005, 0].map(pct), ["86%", "50%", "87%", "99%", ">99%", ">99%", "1%", "<1%", "<1%"]);
});

test("view of the real Monday capture (no win% in it): falls back to the projected margin", async () => {
	const st = storeFor();
	await st.refresh(MON_7PM);
	const v = st.view(MON_7PM);
	assert.equal(v.loaded, true);
	assert.deepEqual([v.week, v.me.name, v.me.score, v.me.proj, v.opp.name, v.opp.score, v.opp.proj], [7, "Hollywood Beach Ballers", "0", "1,469", "Michael's Magnificent Team", "0", "1,530"]);
	assert.equal(v.leading, null);
	assert.equal(v.projectedWin, false);
	assert.equal(v.outlook, "Projected loss by 61", "fallback when win probability is unavailable");
	assert.equal(v.winProb, null);
	assert.equal(v.live, true);
});

test("view of a real mid-week capture: shows win probability instead of the margin", async () => {
	const st = storeFor({}, { STUB_FIXTURE: liveWp });
	await st.refresh(T("2026-12-03T01:00:00Z"));
	const v = st.view(T("2026-12-03T01:00:00Z"));
	assert.deepEqual([v.me.score, v.opp.score, v.me.proj, v.opp.proj, v.leading, v.winProb], ["934", "734", "1,586", "1,425", true, "86%"]);
	assert.equal(v.outlook, "86% win probability");
	assert.ok(!/margin|by 161|win by|loss by/.test(v.outlook));
});

test("view: leading, projected win, win%", async () => {
	const fx = path.join(os.tmpdir(), `fantasy-fx-${process.pid}.json`);
	fs.writeFileSync(fx, JSON.stringify({ ...real, me: { ...real.me, actual: 412.5, projTotal: 1650.4 }, opp: { ...real.opp, actual: 388, projTotal: 1520 }, margin: 130.4, winProb: 0.874 }));
	const st = storeFor({}, { STUB_FIXTURE: fx });
	await st.refresh(MON_7PM);
	const v = st.view(MON_7PM);
	assert.deepEqual([v.me.score, v.opp.score, v.leading, v.projectedWin, v.outlook, v.winProb], ["412.5", "388", true, true, "87% win probability", "87%"]);
	fs.rmSync(fx);
});

// ------------------------------------------------------------------ matchup panel
const today = JSON.parse(fs.readFileSync(path.join(FX, "matchup_week7_today_2026-12-06.json"), "utf8"));
const preBoard = JSON.parse(fs.readFileSync(path.join(FX, "nba_scoreboard_2026-12-06_pre.json"), "utf8"));

test("records: 6-0 next to the name; ties only when there are any; short player names", async () => {
	assert.equal(record({ wins: 6, losses: 0, ties: 0 }), "6-0");
	assert.equal(record({ wins: 3, losses: 2, ties: 1 }), "3-2-1");
	assert.equal(record(undefined), null);
	assert.equal(shortName("Shai Gilgeous-Alexander"), "S. Gilgeous-Alexander");
	assert.equal(shortName("Nenê"), "Nenê");
	const s = new FantasyStore({ ...CFG }, { log: quiet });
	s.state = { data: today, lastSuccess: "2026-12-06T20:19:00Z", lastAttempt: "2026-12-06T20:19:00Z", lastError: null };
	const v = s.view(T("2026-12-06T20:20:00Z"));
	assert.equal(v.me.name, "Hollywood Beach Ballers");
	assert.equal(v.me.record, "6-0");
	assert.equal(v.opp.record, "3-3");
	s.state.data = real; // older capture without records: no record shown, nothing breaks
	assert.equal(s.view(T("2026-11-30T20:00:00Z")).me.record, null);
	assert.match(s.view(T("2026-11-30T20:00:00Z")).panel.message, /aren't available/);
});

test("scoreboard: real ESPN capture → status per team id; live and final states", () => {
	assert.equal(scoreboardUrl("2026-12-06"), "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=20261206");
	const b = parseScoreboard(preBoard);
	assert.equal(Object.keys(b).length, 14);
	assert.deepEqual(b["10"], { state: "pre", detail: "12/6 - 3:30 PM EST" });
	assert.deepEqual(parseScoreboard({ events: [{ competitions: [{ status: { type: { state: "post", shortDetail: "Final/OT" } }, competitors: [{ team: { id: "14" } }] }] }] })["14"], { state: "post", detail: "Final" });
	assert.deepEqual(parseScoreboard(null), {});
	assert.deepEqual(parseScoreboard({ events: [{ competitions: [{}] }] }), {});
});

test("panel: today's games for both sides, start times before tip-off, live status and points after", async () => {
	const s = new FantasyStore({ ...CFG }, { log: quiet, fetchImpl: async () => ({ ok: true, json: async () => preBoard }) });
	s.state = { data: today, lastSuccess: "2026-12-06T20:19:00Z", lastAttempt: "2026-12-06T20:19:00Z", lastError: null };
	await s.refreshBoard(T("2026-12-06T20:20:00Z"));
	let p = s.view(T("2026-12-06T20:20:00Z")).panel;
	assert.equal(p.day, "TODAY");
	assert.equal(p.me.name, "Hollywood Beach Ballers");
	assert.equal(p.me.record, "6-0");
	assert.equal(p.me.today, "0");
	assert.deepEqual(p.me.rows[0], { name: "A. Sengun", matchup: "vs PHX", status: "3:30 PM", live: false, pts: "", bench: false, injury: null });
	assert.ok(p.me.rows.some((r) => r.matchup.startsWith("@ ")), "away games marked @");
	assert.ok(p.opp.rows.length > 0);
	const benchAt = p.me.rows.findIndex((r) => r.bench);
	assert.ok(benchAt < 0 || p.me.rows.slice(benchAt).every((r) => r.bench), "bench players after starters");

	// Mid-game: HOU live, MIL final; Sengun has 41 points.
	const live = structuredClone(today);
	live.me.games[0].pts = 41;
	live.me.todayPoints = 41;
	s.state.data = live;
	s.fetchImpl = async () => ({ ok: true, json: async () => ({ events: [
		{ competitions: [{ status: { type: { state: "in", shortDetail: "3rd 4:12" } }, competitors: [{ team: { id: "10" } }, { team: { id: "21" } }] }] },
		{ competitions: [{ status: { type: { state: "post", shortDetail: "Final" } }, competitors: [{ team: { id: "15" } }, { team: { id: "26" } }] }] }
	] }) });
	await s.refreshBoard(T("2026-12-06T22:00:00Z"));
	p = s.view(T("2026-12-06T22:00:00Z")).panel;
	assert.deepEqual([p.me.rows[0].status, p.me.rows[0].live, p.me.rows[0].pts], ["3rd 4:12", true, "41"]);
	assert.equal(p.me.today, "41");
	const mil = p.me.rows.find((r) => r.matchup === "@ UTAH");
	assert.deepEqual([mil.status, mil.pts], ["Final", "–"], "started but no points in the last run yet");

	// Scoreboard down: keeps the last board; with none, falls back to start times / "Started".
	s.fetchImpl = async () => { throw new Error("offline"); };
	await s.refreshBoard(T("2026-12-06T22:01:00Z"));
	assert.equal(s.view(T("2026-12-06T22:01:00Z")).panel.me.rows[0].status, "3rd 4:12");
	s.board = null;
	assert.equal(s.view(T("2026-12-06T22:01:00Z")).panel.me.rows[0].status, "Started");
	// Next morning, before the new day's run: labelled with the data's day, not "TODAY".
	assert.equal(s.view(T("2026-12-07T14:00:00Z")).panel.day, "SUN, DEC 6");
});

test("polling cadence: 10 min inside windows, 2 h outside, final poll in the tail, failure retry 5 min", async () => {
	const st = storeFor();
	assert.equal(st.needsRefresh(MON_7PM), true, "never fetched");
	await st.refresh(MON_7PM);
	assert.equal(st.needsRefresh(T("2026-12-01T00:09:00Z")), false);
	assert.equal(st.needsRefresh(T("2026-12-01T00:10:00Z")), true);
	// last in-window poll at 12:55 AM, then the tail catches 1:05 AM; after the tail it goes idle
	const s2 = storeFor();
	await s2.refresh(T("2026-12-01T05:55:00Z"));
	assert.equal(s2.needsRefresh(T("2026-12-01T06:04:00Z")), false);
	assert.equal(s2.needsRefresh(T("2026-12-01T06:05:00Z")), true, "1:05 AM: tail poll");
	await s2.refresh(T("2026-12-01T06:05:00Z"));
	assert.equal(s2.needsRefresh(T("2026-12-01T06:20:00Z")), false, "tail is over; idle cadence now");
	// idle: Tue 10:00 AM → next at noon
	const s3 = storeFor();
	await s3.refresh(T("2026-12-01T15:00:00Z"));
	assert.equal(s3.needsRefresh(T("2026-12-01T16:59:00Z")), false);
	assert.equal(s3.needsRefresh(T("2026-12-01T17:00:00Z")), true);
	// failure → retry gap
	const s4 = storeFor({}, { STUB_MODE: "crash" });
	await s4.refresh(MON_7PM);
	assert.equal(s4.needsRefresh(T("2026-12-01T00:04:00Z")), false);
	assert.equal(s4.needsRefresh(T("2026-12-01T00:05:00Z")), true);
});

test("never overlaps two runs", async () => {
	const st = storeFor({ requestTimeout: 2000 }, { STUB_MODE: "hang" });
	const p = st.refresh(MON_7PM);
	assert.equal(st.needsRefresh(T("2026-12-01T01:00:00Z")), false, "a run is in progress");
	st.config.requestTimeout = 100; await p.catch(() => {});
});

test("fail soft: errors keep the last good score; stale rules scale with the window", async () => {
	const st = storeFor();
	await st.refresh(MON_7PM);
	st.env.STUB_MODE = "errjson";
	await st.refresh(T("2026-12-01T00:10:00Z"));
	assert.equal(st.state.lastError.includes("ESPN returned HTML"), true);
	let v = st.view(T("2026-12-01T00:11:00Z"));
	assert.equal(v.me.proj, "1,469", "last good data still shown");
	assert.equal(v.stale, false, "one miss isn't flagged yet");
	assert.equal(st.view(T("2026-12-01T00:25:00Z")).stale, true, "in a window, failing and 25 min old");
	// no error, in window: stale only after 3 missed intervals (30 min)
	const ok = storeFor(); await ok.refresh(MON_7PM);
	assert.equal(ok.view(T("2026-12-01T00:29:00Z")).stale, false);
	assert.equal(ok.view(T("2026-12-01T00:31:00Z")).stale, true);
	// idle: scoreboard from last night is NOT stale at breakfast, but is after 6 h of silence
	const idle = storeFor(); await idle.refresh(T("2026-12-01T06:05:00Z"));
	assert.equal(idle.view(T("2026-12-01T10:00:00Z")).stale, false, "Tue 5:00 AM: last night's final, ~5 h old");
	assert.equal(idle.view(T("2026-12-01T12:04:00Z")).stale, false, "just under 6 h");
	assert.equal(idle.view(T("2026-12-01T12:10:00Z")).stale, true, "> 6 h of silence = 3 missed idle polls");
});

test("first-ever failure shows a retry message, never blank; disk cache survives restart", async () => {
	const dead = storeFor({}, { STUB_MODE: "crash" });
	assert.equal(dead.view(MON_7PM).message, "Loading…");
	await dead.refresh(MON_7PM);
	assert.deepEqual([dead.view(MON_7PM).loaded, dead.view(MON_7PM).message], [false, "Fantasy score unavailable — retrying"]);
	const d = fs.mkdtempSync(path.join(os.tmpdir(), "fan-")); const cacheFile = path.join(d, "c.json");
	await new FantasyStore(CFG, { env: process.env, cacheFile, log: quiet }).refresh(MON_7PM);
	const reborn = new FantasyStore(CFG, { env: { ...process.env, STUB_MODE: "crash" }, cacheFile, log: quiet });
	assert.equal(reborn.view(T("2026-12-01T00:05:00Z")).me.score, "0");
	assert.equal(reborn.needsRefresh(T("2026-12-01T00:05:00Z")), true, "a cache from before records existed is refetched once");
	assert.equal(reborn.needsRefresh(T("2026-12-01T00:05:00Z")), false, "…only once");
	const withRecords = { ...process.env, STUB_FIXTURE: path.join(FX, "matchup_week7_today_2026-12-06.json") };
	await new FantasyStore(CFG, { env: withRecords, cacheFile, log: quiet }).refresh(MON_7PM);
	const again = new FantasyStore(CFG, { env: { ...process.env, STUB_MODE: "crash" }, cacheFile, log: quiet });
	assert.equal(again.view(T("2026-12-01T00:05:00Z")).me.record, "6-0");
	assert.equal(again.needsRefresh(T("2026-12-01T00:05:00Z")), false, "cache is fresh enough; no immediate refetch");
	fs.rmSync(d, { recursive: true });
});

// ------------------------------------------------------------------ Python wrapper (stand-in fbgm: no network)
const PY = path.join(ROOT, "modules", "MMM-Fantasy", "python", "matchup_json.py");
const FAKE = path.join(__dirname, "fixtures", "fake_fbgm");
const py = (extra = [], env = {}, fbgm = FAKE) => spawnSync("python3", ["-I", PY, "--fbgm-dir", fbgm, "--league-id", "153490", "--team-id", "31", "--season", "2027", ...extra], { encoding: "utf8", env: { PATH: process.env.PATH, ...env } });

test("wrapper: JSON shape, config overrides reach the model, projection math", () => {
	const r = py(); assert.equal(r.status, 0, r.stderr);
	const d = JSON.parse(r.stdout);
	assert.deepEqual(d.me, { id: 31, name: "Team 31 (league 153490, season 2027)", actual: 400, projRest: 600, projTotal: 1000 });
	assert.deepEqual(d.opp, { id: 9, name: "Rivals", actual: 450.5, projRest: 450, projTotal: 900.5 });
	assert.deepEqual([d.ok, d.week, d.margin, d.winProb, d.weekDays.length], [true, 7, 99.5, null, 7]);
	assert.equal(JSON.parse(py(["--win-prob"]).stdout).winProb, 0.679);
});

test("wrapper: matchup panel extras (records, today's games, box-score points); missing internals don't break the score", () => {
	const d = JSON.parse(py([], { FAKE_MODE: "panel" }).stdout);
	assert.deepEqual(d.me.record, { wins: 6, losses: 0, ties: 0 });
	assert.deepEqual(d.opp.record, { wins: 3, losses: 2, ties: 1 });
	assert.equal(d.me.todayPoints, 41);
	assert.deepEqual(d.me.games.map((g) => [g.name, g.team, g.opp, g.home, g.bench, g.pts]), [
		["Alperen Sengun", "HOU", "PHX", true, false, 41], // actual points (statSourceId 0), not the projection
		["Kel'el Ware", "MIL", "UTAH", false, true, null] // bench, not started
	], "IR player and player with no game today are left out; starters first");
	assert.deepEqual(d.opp.games, []);
	const plain = py(); // fbgm without those internals: score still comes out, just no extras
	assert.equal(plain.status, 0);
	assert.equal(JSON.parse(plain.stdout).me.record, undefined);
	assert.match(plain.stderr, /panel extras unavailable/);
});

test("wrapper: failure modes return JSON errors with exit 1", () => {
	const boom = py([], { FAKE_MODE: "boom" });
	assert.equal(boom.status, 1);
	assert.match(JSON.parse(boom.stdout).error, /ValueError: ESPN returned HTML/);
	assert.match(JSON.parse(py([], { FAKE_MODE: "bye" }).stdout).error, /no opponent/);
	const missing = py([], {}, "/nonexistent/fbgm");
	assert.equal(missing.status, 1);
	assert.match(JSON.parse(missing.stdout).error, /cannot import fbgm/);
});

test("wrapper: offline replay serves recorded ESPN responses by fbgm's cache key; a missing recording errors", () => {
	const d = fs.mkdtempSync(path.join(os.tmpdir(), "replay-"));
	const key = crypto.createHash("sha1").update('http://example.test/league{"x": 1}').digest("hex");
	fs.writeFileSync(path.join(d, `${key}.json`), "{}");
	assert.equal(py([], { FAKE_MODE: "replay", FBGM_OFFLINE_DIR: d }).status, 0);
	fs.rmSync(path.join(d, `${key}.json`));
	const miss = py([], { FAKE_MODE: "replay", FBGM_OFFLINE_DIR: d });
	assert.equal(miss.status, 1);
	assert.match(JSON.parse(miss.stdout).error, /no recording/);
	fs.rmSync(d, { recursive: true });
});

// ------------------------------------------------------------------ layout + config
const mods = mmConfig.modules;
const idx = (pred) => mods.findIndex(pred);

test("layout: UNH under the clock (top-left); tides directly under the forecast with the weather (top-right); fantasy right after sports", () => {
	const clock = idx((m) => m.module === "clock");
	assert.equal(mods[clock].position, "top_left");
	const stock = mods[idx((m) => m.module === "MMM-Stock")];
	assert.equal(stock.position, "top_left");
	assert.equal(idx((m) => m.module === "MMM-Stock"), clock + 1, "UNH stacks right under the clock");
	const fc = idx((m) => m.module === "weather" && m.config.type === "forecast");
	const tides = idx((m) => m.module === "MMM-Tides");
	assert.equal(mods[tides].position, "top_right");
	assert.equal(tides, fc + 1, "tides immediately after the forecast, same region");
	assert.equal(mods[tides].config.align, "right");
	const sports = idx((m) => m.module === "MMM-TeamSchedule");
	assert.equal(mods[sports].position, "bottom_bar");
	assert.equal(idx((m) => m.module === "MMM-Fantasy"), sports + 1, "fantasy directly after sports");
	assert.equal(mods[sports + 1].position, "bottom_bar");
});

test("fantasy config: league/team ids, windows, interval live in config.js (no hard-coding in the module)", () => {
	const f = mods.find((m) => m.module === "MMM-Fantasy").config;
	assert.deepEqual([f.leagueId, f.teamId, f.updateInterval], [153490, 31, 300000]);
	assert.equal(f.winProb, true, "win probability is on (it replaced the projected-margin line)");
	assert.deepEqual(f.windows, [
		{ days: [1, 2, 3, 4, 5], start: "19:00", end: "01:00" },
		{ days: [0, 6], start: "12:00", end: "01:00" }
	]);
	const v = fs.readFileSync(path.join(ROOT, "versions.env"), "utf8");
	assert.match(v, /^FBGM_COMMIT=[0-9a-f]{40}$/m, "model pinned to an exact commit");
	assert.match(fs.readFileSync(path.join(ROOT, "scripts", "setup-magicmirror.sh"), "utf8"), /clone_commit .*fantasy-basketball-gm.*FBGM_COMMIT/);
});
