// MMM-Sounds tests: event detection (pure), the player (fake spawn/clock), the TeamSchedule feed, the phone-page command.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");

const root = path.join(__dirname, "..");
const { EVENTS, gameEvents, fantasyEvents } = require(path.join(root, "modules/MMM-Sounds/lib/detect"));
const { SoundPlayer } = require(path.join(root, "modules/MMM-Sounds/lib/player"));
const DEFAULTS = require(path.join(root, "modules/MMM-Sounds/lib/defaults"));
const bus = require(path.join(root, "modules/MMM-Sounds/lib/bus"));
const { clockSeconds } = require(path.join(root, "modules/MMM-TeamSchedule/lib/espn"));
const { TeamStore } = require(path.join(root, "modules/MMM-TeamSchedule/lib/store"));
const { Controller } = require(path.join(root, "modules/MMM-Control/lib/controller"));
const mmConfig = require(path.join(root, "config/config.js"));

/** Feed a sequence of snapshots through the detector; returns the events fired at each step. */
function run (snaps, opts) {
	let memo;
	return snaps.map((g) => { const r = gameEvents(memo, g, opts); memo = r.memo; return r.events; });
}
const KEY = { profile: "key-moments", sport: "basketball" };
const g = (state, period, clock, us, them, statusName = state === "in" ? "STATUS_IN_PROGRESS" : "") => ({ state, period, clock, us, them, usScore: us, themScore: them, statusName });

// ------------------------------------------------------------------ detection
test("detect: first sighting is only a baseline — a restart mid-game plays nothing", () => {
	assert.deepEqual(run([g("in", 4, 60, 100, 98)], KEY), [[]]);
	assert.deepEqual(run([g("post", 4, 0, 100, 98)], KEY), [[]], "a game already over when first seen: no chime");
	assert.deepEqual(run([g("in", 2, 300, 50, 40), g("in", 2, 200, 55, 40)], { profile: "scores", sport: "soccer" })[0], []);
});

test("detect (Heat): tipoff, end of each quarter, 2:00 left in the 4th — nothing for ordinary baskets", () => {
	const ev = run([
		g("pre", 0, 720, 0, 0),
		g("in", 1, 700, 2, 0), // tipoff
		g("in", 1, 400, 20, 22), g("in", 1, 0, 30, 28, "STATUS_END_PERIOD"), // Q1 over
		g("in", 2, 600, 35, 30), // same break not repeated
		g("in", 3, 500, 70, 66), // missed the halftime poll entirely → still one period-end
		g("in", 3, 0, 80, 80, "STATUS_END_PERIOD"), g("in", 4, 400, 88, 90),
		g("in", 4, 119, 100, 101), g("in", 4, 90, 100, 103) // crunch once; same leader → no lead change
	], KEY);
	assert.deepEqual(ev, [[], ["tipoff"], [], ["period-end"], [], ["period-end"], ["period-end"], [], ["crunch-time"], []]);
});

test("detect (Heat): lead changes only count in the last 2 min of the 4th (and OT)", () => {
	const ev = run([
		g("in", 3, 300, 70, 66), g("in", 3, 200, 70, 72), // Q3 lead change: silent
		g("in", 4, 200, 90, 88), g("in", 4, 130, 90, 92), // Q3 break missed between polls; 2:10 left: lead change silent
		g("in", 4, 100, 95, 92), g("in", 4, 60, 95, 95), g("in", 4, 30, 95, 97), // tie keeps the old leader
		g("in", 4, 0, 99, 99, "STATUS_END_PERIOD"), g("in", 5, 60, 104, 103)
	], KEY);
	assert.deepEqual(ev, [[], [], ["period-end"], [], ["crunch-time", "lead-us"], [], ["lead-them"], ["period-end"], ["lead-us"]]);
});

test("detect: finals — win chimes once, a loss or draw stays silent in the events only as final-loss/none", () => {
	assert.deepEqual(run([g("in", 4, 10, 100, 98), g("post", 4, 0, 102, 98), g("post", 4, 0, 102, 98)], KEY), [[], ["final-win"], []]);
	assert.deepEqual(run([g("in", 4, 10, 90, 98), g("post", 4, 0, 90, 98)], KEY), [[], ["final-loss"]]);
	assert.deepEqual(run([g("in", 2, 10, 1, 1), g("post", 2, 0, 1, 1)], { profile: "scores", sport: "soccer" }), [[], []]);
	assert.equal(DEFAULTS.sounds["final-loss"], null, "a loss has no sound by default");
});

test("detect (scores): goals for Man Utd, scores for football, a thud for the other side", () => {
	assert.deepEqual(run([g("in", 1, null, 0, 0), g("in", 1, null, 1, 0), g("in", 2, null, 1, 1), g("in", 2, null, 1, 1)], { profile: "scores", sport: "soccer" }),
		[[], ["goal-us"], ["score-them"], []]);
	assert.deepEqual(run([g("in", 1, 500, 0, 0), g("in", 1, 300, 7, 3)], { profile: "scores", sport: "football" }), [[], ["score-us", "score-them"]]);
	assert.deepEqual(run([g("pre", 0, null, null, null), g("in", 1, 900, 0, 0)], { profile: "scores", sport: "football" }), [[], []], "no tipoff for football");
});

test("detect: fantasy lead flips within a week; a new week starts a fresh baseline", () => {
	let memo; const step = (d) => { const r = fantasyEvents(memo, d); memo = r.memo; return r.events; };
	assert.deepEqual(step({ week: 7, me: 100, opp: 90 }), []);
	assert.deepEqual(step({ week: 7, me: 110, opp: 95 }), []);
	assert.deepEqual(step({ week: 7, me: 110, opp: 115 }), ["fantasy-lead-them"]);
	assert.deepEqual(step({ week: 7, me: 115, opp: 115 }), [], "a tie isn't a lead change");
	assert.deepEqual(step({ week: 7, me: 120, opp: 115 }), ["fantasy-lead-us"]);
	assert.deepEqual(step({ week: 8, me: 0, opp: 10 }), [], "new week");
});

test("detect: one sound per game per poll — the most important event wins", () => {
	const { mostImportant, PRIORITY } = require(path.join(root, "modules/MMM-Sounds/lib/detect"));
	assert.equal(mostImportant(["crunch-time", "lead-us"]), "lead-us");
	assert.equal(mostImportant(["score-us", "score-them"]), "score-us");
	assert.equal(mostImportant(["period-end", "tipoff"]), "period-end");
	assert.equal(mostImportant([]), null);
	assert.deepEqual([...PRIORITY].sort(), EVENTS.filter((e) => !e.startsWith("fantasy")).sort(), "every game event has a rank");
});

// ------------------------------------------------------------------ player
function player (over = {}, cfg = {}) {
	let t = Date.parse("2026-12-08T20:00:00-05:00"); // 8 PM ET
	const spawned = []; const children = [];
	const p = new SoundPlayer({ ...DEFAULTS, ...cfg }, {
		now: () => new Date(t), log: { log () {}, warn () {} },
		spawn: (bin, args) => { spawned.push([bin, ...args]); const c = new EventEmitter(); c.kill = () => {}; children.push(c); return c; },
		...over
	});
	return { p, spawned, children, at: (iso) => { t = Date.parse(iso); }, tick: (ms) => { t += ms; } };
}

test("player: quiet hours wrap midnight in Eastern time; test plays ignore them and the off switch", () => {
	const { p, at, spawned } = player();
	for (const [iso, q] of [["2026-12-08T22:59:00-05:00", false], ["2026-12-08T23:00:00-05:00", true], ["2026-12-09T03:00:00-05:00", true], ["2026-12-09T08:59:00-05:00", true], ["2026-12-09T09:00:00-05:00", false]]) {
		at(iso); assert.equal(p.quiet(), q, iso);
	}
	at("2026-12-09T01:00:00-05:00");
	assert.equal(p.play("tipoff"), "quiet");
	p.enabled = false;
	assert.equal(p.play("tipoff", { test: true }), "queued");
	assert.equal(spawned.length, 1);
	at("2026-12-09T12:00:00-05:00");
	assert.equal(p.play("tipoff"), "off");
});

test("player: built-in files exist for every mapped event; custom/<event>.wav overrides; null = silent", () => {
	const { p } = player();
	for (const e of EVENTS) {
		const name = DEFAULTS.sounds[e];
		if (name) assert.ok(fs.existsSync(path.join(root, "modules/MMM-Sounds/sounds", `${name}.wav`)), `${e} → ${name}.wav missing`);
	}
	assert.match(p.fileFor("goal-us"), /sounds\/goal\.wav$/);
	assert.equal(p.fileFor("final-loss"), null);
	const custom = fs.mkdtempSync(path.join(os.tmpdir(), "snd-"));
	fs.writeFileSync(path.join(custom, "final-loss.wav"), "RIFF");
	const c = player({ customDir: custom }).p;
	assert.equal(c.fileFor("final-loss"), path.join(custom, "final-loss.wav"));
	const evil = player({}, { sounds: { tipoff: "../../../etc/passwd" } }).p;
	assert.equal(evil.fileFor("tipoff"), null, "sound names can't walk out of sounds/");
});

test("player: one at a time, minGap apart, short queue that drops extras", async () => {
	const { p, spawned, children, tick } = player({}, { minGapSeconds: 0.05, maxQueue: 2 });
	assert.equal(p.play("tipoff"), "queued");
	assert.equal(p.play("goal-us"), "queued");
	assert.equal(p.play("score-them"), "queued");
	assert.equal(p.play("final-win"), "full", "queue of 2 is full while one plays");
	assert.equal(spawned.length, 1);
	assert.deepEqual(spawned[0].slice(0, 2), ["aplay", "-q"]);
	children[0].emit("exit", 0); // finished immediately: next waits for the gap
	assert.equal(spawned.length, 1);
	tick(60); await new Promise((r) => setTimeout(r, 70));
	assert.equal(spawned.length, 2);
	assert.match(spawned[1].at(-1), /goal\.wav$/);
});

test("player: a missing aplay is logged once and never throws", () => {
	const warns = [];
	const { p, children } = player({ log: { log () {}, warn: (m) => warns.push(m) } }, { minGapSeconds: 0 });
	p.play("tipoff");
	children[0].emit("error", Object.assign(new Error("spawn aplay ENOENT"), { code: "ENOENT" }));
	p.play("goal-us");
	children[1].emit("error", Object.assign(new Error("spawn aplay ENOENT"), { code: "ENOENT" }));
	assert.equal(warns.length, 1);
	const t = player({ spawn: () => { throw new Error("EACCES"); } }).p;
	assert.equal(t.play("tipoff"), "queued");
});

// ------------------------------------------------------------------ feeds into the bus
test("espn: clock seconds from the number or from displayClock", () => {
	assert.equal(clockSeconds({ clock: 95.0 }), 95);
	assert.equal(clockSeconds({ displayClock: "1:55" }), 115);
	assert.equal(clockSeconds({ displayClock: "34.2" }), 34.2);
	assert.equal(clockSeconds({ displayClock: "90'+3'" }), null);
	assert.equal(clockSeconds(null), null);
});

test("TeamSchedule feed: only teams refreshed now, only games live / starting within 2 h / ended within 8 h", () => {
	const now = new Date("2026-12-08T20:00:00Z");
	const ev = (id, state, hoursFromNow) => ({ id, state, date: new Date(now.getTime() + hoursFromNow * 3600e3).toISOString(), period: 2, clock: 100, statusName: "", usScore: 1, themScore: 0 });
	const store = new TeamStore({ teams: [{ name: "Heat", sport: "basketball", league: "nba", id: "14" }, { name: "Canes", sport: "football", league: "college-football", id: "2390" }] }, { log: { warn () {} } });
	store.state = {
		"basketball/nba/14": { lastSuccess: now.toISOString(), events: [ev("a", "in", -1), ev("b", "pre", 1.5), ev("c", "pre", 3), ev("d", "post", -7), ev("e", "post", -30)] },
		"football/college-football/2390": { lastSuccess: "2026-12-08T19:00:00.000Z", events: [ev("x", "in", -1)] } // failed this poll
	};
	const feed = store.soundFeed(now);
	assert.equal(feed.length, 1);
	assert.deepEqual(feed[0].team, { id: "14", name: "Heat", sport: "basketball" });
	assert.deepEqual(feed[0].games.map((x) => x.id), ["a", "b", "d"]);
	assert.deepEqual(Object.keys(feed[0].games[0]).sort(), ["clock", "id", "period", "state", "statusName", "themScore", "usScore"]);
});

test("bus: one shared emitter across require paths", () => {
	assert.equal(require(path.join(root, "modules/MMM-Sounds/lib/bus.js")), bus);
	assert.ok(bus instanceof EventEmitter);
});

// ------------------------------------------------------------------ phone page command
test("controller: sounds on/off is saved; test plays only known events; absent when MMM-Sounds isn't configured", async () => {
	const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ctl-")), "settings.json");
	const played = []; const emitted = [];
	const c = new Controller({
		config: { panelSeconds: 60 }, defaultSymbol: "UNH", teams: [], settingsFile: file, log: { warn () {}, log () {}, error () {} },
		soundEvents: EVENTS, testSound: async (e) => { played.push(e); return "queued"; }, emit: (n, p) => emitted.push([n, p])
	});
	assert.deepEqual(c.state().sounds, { enabled: true, events: EVENTS, quiet: null, volume: null });
	assert.match((await c.sounds({ enabled: false })).message, /off/);
	assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).sounds.enabled, false);
	assert.deepEqual(emitted.at(-1)[1].sounds, { enabled: false, volume: null });
	assert.match((await c.sounds({ test: "goal-us" })).message, /Playing goal-us/);
	assert.deepEqual(played, ["goal-us"]);
	for (const bad of [{ test: "../../x" }, { test: "rm -rf" }, { enabled: "yes" }, {}, { test: "tipoff", enabled: true }]) await assert.rejects(c.sounds(bad), /Unknown sound|Bad value/);
	const none = new Controller({ config: { panelSeconds: 60 }, defaultSymbol: "UNH", teams: [], settingsFile: file, log: { warn () {} }, emit () {} });
	assert.deepEqual(none.state().sounds.events, []);
	await assert.rejects(none.sounds({ test: "tipoff" }), /aren't set up/);
});

test("config: MMM-Sounds has no screen position; 1-min live polling and 5-min fantasy", () => {
	const m = (name) => mmConfig.modules.find((x) => x.module === name);
	assert.equal(m("MMM-Sounds").position, undefined);
	assert.deepEqual(m("MMM-Sounds").config.quietHours, { start: "23:00", end: "09:00" });
	assert.equal(m("MMM-TeamSchedule").config.liveUpdateInterval, 60 * 1000);
	assert.equal(m("MMM-Fantasy").config.updateInterval, 5 * 60 * 1000);
	assert.ok(mmConfig.modules.indexOf(m("MMM-RemoteGuard")) < mmConfig.modules.indexOf(m("MMM-Remote-Control")));
});
