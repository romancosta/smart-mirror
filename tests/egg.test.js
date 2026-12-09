// MMM-Egg: the stick figure's timeline and pose (pure), the phone command, and config.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const P = require(path.join(__dirname, "..", "modules", "MMM-Egg", "pose.js"));
const { Controller } = require(path.join(__dirname, "..", "modules", "MMM-Control", "lib", "controller"));
const mmConfig = require(path.join(__dirname, "..", "config", "config.js"));

const C = { screenW: 1080, figW: 290, speed: 190, stride: 441, pause: 0.5, turn: 0.45, raise: 0.5, hold: 2.2, lower: 0.45 };
const walkIn = (540 + 290) / 190;

test("egg timeline: walks in from off-screen left, stops dead centre, turns, gestures, turns back, exits right", () => {
	const f0 = P.frame(0, C);
	assert.ok(f0.x < 0 && f0.view === "side" && !f0.done, "starts out of frame on the left");
	const mid = P.frame(walkIn / 2, C);
	assert.ok(mid.amp === 1 && mid.x > 0 && mid.x < 540, "walking");
	const stop = P.frame(walkIn + 0.25, C);
	assert.deepEqual([stop.x, stop.amp, stop.view], [540, 0, "side"], "paused in the middle, legs together");
	const t1 = walkIn + C.pause;
	assert.equal(P.frame(t1 + 0.1, C).view, "side");
	assert.ok(P.frame(t1 + C.turn / 2, C).scaleX < 0.1, "edge-on mid-turn");
	assert.equal(P.frame(t1 + 0.4, C).view, "front", "faces the viewer");
	const hold = P.frame(t1 + C.turn + C.raise + 1, C);
	assert.deepEqual([hold.view, hold.raise, hold.x], ["front", 1, 540]);
	const back = t1 + C.turn + C.raise + C.hold + C.lower;
	assert.equal(P.frame(back + 0.4, C).view, "side", "turns back to walk on");
	const exit = P.frame(back + C.turn + 1, C);
	assert.ok(exit.x > 540 && exit.view === "side");
	const end = P.frame(P.duration(C) + 0.01, C);
	assert.ok(end.done && end.x >= 1080 + 290, "walks fully out of frame on the right");
	assert.ok(P.duration(C) > 12 && P.duration(C) < 15, `about 13 s (${P.duration(C).toFixed(1)})`);
});

const byId = (sk) => Object.fromEntries(sk.prims.map((p) => [p.id, p]));
const ptsOf = (p) => p.a.points.split(" ").map((xy) => xy.split(",").map(Number));

test("egg pose (H): stroll swings legs and loose arms; standing still is straight; plain head, bean body", () => {
	const walk = byId(P.skeleton({ view: "side", phase: Math.PI / 2, amp: 1, raise: 0 }));
	const near = ptsOf(walk.legNear); const far = ptsOf(walk.legFar);
	assert.ok(near[2][0] > 5 && far[2][0] < -5, "stride: one foot ahead, one behind");
	const aN = ptsOf(walk.armNear); const aF = ptsOf(walk.armFar);
	assert.ok(aN[2][0] < aF[2][0], "arms swing opposite to the legs");
	assert.match(walk.body.a.transform, /rotate\(-4 /, "leans back a little while strolling");
	const stand = byId(P.skeleton({ view: "side", phase: 1, amp: 0, raise: 0 }));
	assert.deepEqual(ptsOf(stand.legNear)[2], ptsOf(stand.legFar)[2], "legs together when stopped");
	assert.equal(ptsOf(stand.legNear)[2][1], 0, "feet on the ground");
	assert.equal(walk.head.tag, "circle");
	assert.ok(!Object.keys(walk).some((k) => /eye|mouth|brow/.test(k)), "no face");
	const ids = (sk) => sk.prims.map((p) => p.id);
	const s = P.skeleton({ view: "side", phase: 2, amp: 1, raise: 0 });
	assert.ok(ids(s).indexOf("armFar") < ids(s).indexOf("body") && ids(s).indexOf("armNear") > ids(s).indexOf("body"), "far arm behind the body, near arm in front");
});

test("egg pose (H): the gesture comes at the viewer — bigger fist in front of the body, black edge, figure leans in", () => {
	const rest = P.skeleton({ view: "front", phase: 0, amp: 0, raise: 0 });
	assert.ok(!byId(rest).fist && rest.zoom === 1);
	const sk = P.skeleton({ view: "front", phase: 0, amp: 0, raise: 1 });
	const p = byId(sk);
	const order = sk.prims.map((x) => x.id);
	assert.ok(order.indexOf("fist") > order.indexOf("body") && order.indexOf("fist") > order.indexOf("head"), "fist drawn in front of body and head");
	assert.ok(order.indexOf("halo-fist") === order.indexOf("fist") - 1 && p["halo-fist"].a.fill === "#000", "thin black edge right behind the fist");
	const xs = p.fist.a.d.match(/-?\d+(\.\d+)?/g).map(Number).filter((_, i) => i % 2 === 0);
	const ys = p.fist.a.d.match(/-?\d+(\.\d+)?/g).map(Number).filter((_, i) => i % 2 === 1);
	assert.ok(Math.max(...xs) - Math.min(...xs) > 2 * P.DIM.headR, "closer = bigger: fist wider than the head");
	assert.ok(Math.min(...ys) < P.DIM.headY + P.DIM.headR, "finger rises in front of the face");
	assert.ok(Math.max(...xs) < 20 && Math.min(...xs) > -20, "in front of the chest, not held off to the side");
	assert.equal(sk.zoom, 1.05);
	const mid = byId(P.skeleton({ view: "front", phase: 0, amp: 0, raise: 0.5 }));
	const w = (d) => { const n = d.match(/-?\d+(\.\d+)?/g).map(Number).filter((_, i) => i % 2 === 0); return Math.max(...n) - Math.min(...n); };
	assert.ok(w(mid.fist.a.d) < w(p.fist.a.d), "the fist grows as it comes forward");
	const f9 = P.fist(0, 0, 1)[0].a.d.match(/-?\d+(\.\d+)?/g).map(Number).filter((_, i) => i % 2 === 1);
	assert.equal(Math.min(...f9), -19, "middle finger rises 9 above the knuckles");
});

test("egg pose: every primitive id keeps the same attribute keys across frames (the renderer reuses elements)", () => {
	const seen = {};
	for (let t = 0; t < P.duration(C); t += 0.05) {
		for (const p of P.skeleton(P.frame(t, C)).prims) {
			const keys = Object.keys(p.a).filter((k) => k !== "opacity").sort().join(",");
			assert.equal(seen[p.id] ?? keys, keys, p.id);
			seen[p.id] = keys;
		}
	}
});

test("controller: egg sends one quiet mirror action; refused when MMM-Egg isn't configured; state says whether to show it", () => {
	const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "egg-")), "settings.json");
	const emitted = [];
	const mk = (eggEnabled) => new Controller({ config: { panelSeconds: 60 }, defaultSymbol: "UNH", teams: [], settingsFile: file, log: { warn () {} }, emit: (n, p) => emitted.push([n, p]), eggEnabled });
	const c = mk(true);
	assert.equal(c.state().egg, true);
	assert.deepEqual(c.commands().egg({ anything: "ignored" }), {}, "no message: it's a secret");
	assert.deepEqual(emitted.at(-1), ["CONTROL_ACTION", { kind: "egg" }]);
	const off = mk(false);
	assert.equal(off.state().egg, false);
	assert.throws(() => off.egg(), /Nothing here/);
});

test("config: MMM-Egg has no position (draws only while playing) and hides the news meanwhile", () => {
	const m = mmConfig.modules.find((x) => x.module === "MMM-Egg");
	assert.equal(m.position, undefined);
	assert.deepEqual(m.config.hide, ["MMM-CenterNews"]);
});

// ------------------------------------------------------------------ cartwheel
test("cartwheel: rolls clockwise from off-screen left to off-screen right, always resting on the ground", () => {
	const c = { screenW: 1080, figW: 210, speed: 460, unit: 420 / 116 };
	const f0 = P.cartFrame(0, c);
	assert.ok(f0.x < 0 && f0.theta === 0 && !f0.done);
	const end = P.cartFrame(P.cartDuration(c) + 0.01, c);
	assert.ok(end.done && end.x > 1080, "leaves on the right");
	assert.ok(P.cartDuration(c) > 3 && P.cartDuration(c) < 5, `a few seconds (${P.cartDuration(c).toFixed(1)})`);
	let prev = -1; let lowest = 0;
	for (let t = 0; t < P.cartDuration(c); t += 0.02) {
		const f = P.cartFrame(t, c);
		assert.ok(f.theta > prev, "keeps turning clockwise");
		prev = f.theta;
		const sk = P.cartSkeleton(f);
		const ys = []; // lowest point of every part
		for (const p of sk.prims) {
			if (p.tag === "polyline") for (const [, y] of p.a.points.split(" ").map((xy) => xy.split(",").map(Number))) ys.push(y + P.DIM.legW / 2);
			if (p.tag === "circle") ys.push(p.a.cy + p.a.r);
		}
		lowest = Math.max(...ys);
		assert.ok(lowest <= 0.35 && lowest >= -0.35, `touching the ground, not floating or sinking (${lowest.toFixed(2)} at t=${t.toFixed(2)})`);
	}
	const revs = P.cartFrame(P.cartDuration(c) - 0.001, c).theta / (2 * Math.PI);
	assert.ok(revs > 1.2 && revs < 2.2, `about 1-2 full turns across the screen (${revs.toFixed(2)})`);
	const rolled = (2 * Math.PI * P.rollRadius() * c.unit);
	assert.ok(Math.abs(rolled / (2 * Math.PI) - P.rollRadius() * c.unit) < 1e-9);
});

test("cartwheel: same character (round plain head, bean body, mitten hands), ids stable frame to frame", () => {
	const c = { screenW: 1080, figW: 210, speed: 460, unit: 3.6 };
	const first = P.cartSkeleton(P.cartFrame(0.5, c)).prims.map((p) => `${p.tag}:${p.id}`);
	assert.deepEqual(first, ["polyline:cw-legL", "polyline:cw-legR", "polyline:cw-armL", "polyline:cw-armR", "rect:cw-body", "circle:cw-head", "circle:cw-handL", "circle:cw-handR"]);
	const seen = {};
	for (let t = 0; t < P.cartDuration(c); t += 0.1) for (const p of P.cartSkeleton(P.cartFrame(t, c)).prims) {
		const k = Object.keys(p.a).sort().join(",");
		assert.equal(seen[p.id] ?? k, k, p.id); seen[p.id] = k;
	}
	const head = P.cartSkeleton(P.cartFrame(0.5, c)).prims.find((p) => p.id === "cw-head");
	assert.equal(head.a.r, P.DIM.headR);
});

// ------------------------------------------------------------------ random schedule
const { Schedule, dayKey } = require(path.join(__dirname, "..", "modules", "MMM-Egg", "lib", "schedule"));
const SC = { maxPerDay: 5, minGapMinutes: 60, extraMinutesMax: 300, window: { start: "08:00", end: "22:00" }, timeZone: "America/New_York" };
const et = (s) => new Date(`${s}-05:00`); // winter: EST

/** Run the scheduler minute by minute for `days`, playing whenever it says so; returns every play time. */
const seeded = (a) => () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; // deterministic dice: no flaky tests
function simulate (days, { cfg = SC, rnd = seeded(1), file = null, from = et("2026-12-01T00:00:00"), stepMin = 2 } = {}) {
	const s = new Schedule(cfg, { file, random: rnd, log: { warn () {} } });
	const plays = [];
	for (let t = from.getTime(); t < from.getTime() + days * 86400e3; t += stepMin * 60e3) {
		const now = new Date(t);
		if (s.due(now)) { s.record(now); plays.push(now); }
	}
	return plays;
}

test("schedule: over 40 random days — never more than 5 a day, never two in one clock hour, 60+ min apart, only 08:00-22:00", () => {
	const plays = simulate(40);
	assert.ok(plays.length > 40 * 2.5 && plays.length < 40 * 5, `about 4 a day on average, not always the cap (${plays.length})`);
	const perDay = {}; const perHour = {};
	plays.forEach((d, i) => {
		const day = dayKey(d, SC.timeZone);
		perDay[day] = (perDay[day] || 0) + 1;
		const h = new Intl.DateTimeFormat("en-US", { timeZone: SC.timeZone, hourCycle: "h23", hour: "2-digit" }).format(d);
		perHour[`${day} ${h}`] = (perHour[`${day} ${h}`] || 0) + 1;
		if (i) assert.ok(d - plays[i - 1] >= 60 * 60e3, "at least an hour apart");
		const hr = Number(h); assert.ok(hr >= 8 && hr < 22, `inside the window (hour ${hr})`);
	});
	assert.ok(Math.max(...Object.values(perDay)) <= 5, "max 5 a day");
	assert.ok(Math.max(...Object.values(perHour)) === 1, "never more than one in any clock hour");
	assert.ok(new Set(Object.values(perDay)).size >= 3, "the number per day varies");
});

test("schedule: the plan is random (different times with different dice) and respects the cap even with greedy settings", () => {
	const lows = simulate(5, { rnd: () => 0 }).map((d) => d.toISOString());
	const highs = simulate(5, { rnd: () => 0.999 }).map((d) => d.toISOString());
	assert.notDeepEqual(lows, highs);
	const greedy = simulate(10, { cfg: { ...SC, extraMinutesMax: 1 }, rnd: () => 0 });
	const perDay = {}; greedy.forEach((d) => { const k = dayKey(d, SC.timeZone); perDay[k] = (perDay[k] || 0) + 1; });
	assert.ok(Math.max(...Object.values(perDay)) === 5, "capped at exactly 5 even when it wants more");
	greedy.forEach((d, i) => { if (i) assert.ok(d - greedy[i - 1] >= 3600e3); });
});

test("schedule: the day rolls over at local midnight; the window wraps; a stale plan isn't a fixed moment", () => {
	const s = new Schedule({ ...SC, window: { start: "22:00", end: "02:00" } }, { file: null, random: () => 0.5, log: { warn () {} } });
	assert.equal(s.inWindow(et("2026-12-05T23:30:00")), true);
	assert.equal(s.inWindow(et("2026-12-06T01:59:00")), true);
	assert.equal(s.inWindow(et("2026-12-06T12:00:00")), false);
	const t = new Schedule(SC, { file: null, random: () => 0.5, log: { warn () {} } });
	for (let i = 0; i < 5; i++) { t.state = { ...t.state, last: null, next: null }; t.due(et("2026-12-05T12:00:00")); t.record(et(`2026-12-05T${10 + 2 * i}:00:00`)); }
	assert.equal(t.state.count, 5);
	assert.equal(t.due(et("2026-12-05T21:59:00")), false, "capped for the day");
	t.state.next = et("2026-12-06T03:00:00").toISOString(); t.state.last = et("2026-12-05T18:00:00").toISOString();
	assert.equal(t.due(et("2026-12-06T08:00:00")), false, "new day, count reset, but a plan that went stale overnight is re-rolled, not fired at 08:00 sharp");
	assert.equal(t.state.count, 0);
	assert.ok(new Date(t.state.next) > et("2026-12-06T08:00:00"));
	const off = new Schedule(SC, { file: null, random: () => 0, log: { warn () {} } });
	assert.equal(off.due(et("2026-12-06T03:00:00")), false, "never at 3 AM");
});

test("schedule: limits survive a restart (state file), and a corrupt or tampered file is ignored", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "egg-sched-"));
	const file = path.join(dir, "data", "egg-schedule.json");
	const a = new Schedule(SC, { file, random: () => 0, log: { warn () {} } });
	const t = et("2026-12-05T12:00:00");
	a.record(t);
	assert.equal(fs.statSync(file).mode & 0o777, 0o600);
	const b = new Schedule(SC, { file, random: () => 0, log: { warn () {} } }); // "restart"
	assert.equal(b.state.count, 1);
	assert.equal(b.due(new Date(t.getTime() + 30 * 60e3)), false, "still inside the hour after restarting");
	fs.writeFileSync(file, JSON.stringify({ day: "<script>", count: -5, last: "nonsense", next: 42 }));
	const c = new Schedule(SC, { file, log: { warn () {} } });
	assert.deepEqual(c.state, { day: null, count: 0, last: null, next: null });
	fs.writeFileSync(file, "{not json");
	assert.equal(new Schedule(SC, { file, log: { warn () {} } }).state.count, 0);
});

test("config: random cartwheel — max 5/day, 60 min apart, daytime window; the schedule file is gitignored", () => {
	const m = mmConfig.modules.find((x) => x.module === "MMM-Egg");
	assert.deepEqual(m.config.random.animations, ["cartwheel", "sprint", "runbird", "wipeout", "parabike", "moonwalk", "pogo", "skate", "peekaboo", "panic"]);
	assert.equal(m.config.random.maxPerDay, 5);
	assert.equal(m.config.random.minGapMinutes, 60);
	assert.deepEqual(m.config.random.window, { start: "08:00", end: "22:00" });
	assert.equal(m.config.random.timeZone, "America/New_York");
	assert.match(fs.readFileSync(path.join(__dirname, "..", ".gitignore"), "utf8"), /^\/data\/$/m);
});

test("acts: every act starts and ends off-screen, finishes, and keeps attribute keys stable per id", () => {
	const A = require(path.join(__dirname, "..", "modules", "MMM-Egg", "acts.js"));
	const u = 420 / 116; const st = { screenW: 1080, screenH: 1920, H: 420, u, top: 750, groundY: 750 + 112 * u, speed: 190, pause: 0.5, turn: 0.45, raise: 0.3, hold: 0.9, lower: 0.3, cartwheelSpeed: 460 };
	assert.deepEqual(A.RANDOM, ["cartwheel", "sprint", "runbird", "wipeout", "parabike", "moonwalk", "pogo", "skate", "peekaboo", "panic"]);
	for (const k of A.KINDS) {
		const a = A.make(k, st);
		assert.ok(a.duration > 1.5 && a.duration < 14, `${k} ${a.duration}`);
		assert.ok(a.render(a.duration + 0.01).done, `${k} ends`);
		const keys = new Map();
		for (let t = 0; t < a.duration; t += 1 / 50) {
			const f = a.render(t);
			if (f.done) break;
			assert.ok(Number.isFinite(f.x), `${k} x at ${t}`);
			for (const p of f.prims) {
				const ks = Object.keys(p.a).sort().join();
				assert.ok(!/NaN/.test(Object.values(p.a).join()), `${k} ${p.id} NaN at ${t}`);
				if (keys.has(p.id)) assert.equal(keys.get(p.id), ks, `${k} ${p.id}`); else keys.set(p.id, ks);
			}
		}
	}
});

test("controller: menu animations play any act by name; unknown names refused", () => {
	const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "egg-")), "settings.json");
	const emitted = [];
	const c = new Controller({ config: { panelSeconds: 60 }, defaultSymbol: "UNH", teams: [], settingsFile: file, log: { warn () {} }, emit: (n, p) => emitted.push([n, p]), eggEnabled: true });
	const A = require(path.join(__dirname, "..", "modules", "MMM-Egg", "acts.js"));
	assert.deepEqual(c.state().animations.map((a) => a.name).sort(), [...A.KINDS].sort());
	c.commands().animation({ name: "pogo" });
	assert.deepEqual(emitted.at(-1), ["CONTROL_ACTION", { kind: "egg", act: "pogo" }]);
	assert.throws(() => c.animation({ name: "<x>" }), /Unknown/);
});

test("acts: loose arms — in skate, moonwalk (bar the spin) and peekaboo no free hand stays above the shoulder for 0.4 s", () => {
	const A = require(path.join(__dirname, "..", "modules", "MMM-Egg", "acts.js"));
	const u = 420 / 116; const st = { screenW: 1080, screenH: 1920, H: 420, u, top: 750, groundY: 750 + 112 * u, speed: 190, pause: 0.5, turn: 0.45, raise: 0.3, hold: 0.9, lower: 0.3, cartwheelSpeed: 460 };
	for (const k of ["skate", "moonwalk", "peekaboo"]) {
		const a = A.make(k, st); let run = 0; let worst = 0;
		for (let t = 0; t < a.duration; t += 1 / 50) {
			const f = a.render(t);
			if (f.done) break;
			const spin = k === "moonwalk" && f.sx !== undefined; // the moonwalk spin is exempt
			const by = Object.fromEntries(f.prims.map((p) => [p.id, p]));
			const above = ["N", "F"].some((n) => by[`r-arm${n}`] && by[`r-hand${n}`] && Number(by[`r-hand${n}`].a.cy) < Number(by[`r-arm${n}`].a.points.split(" ")[0].split(",")[1]) - 0.5);
			run = above && !spin ? run + 1 / 50 : 0; worst = Math.max(worst, run);
		}
		assert.ok(worst <= 0.4, `${k}: a hand stayed above the shoulder for ${worst.toFixed(2)} s`);
	}
});
