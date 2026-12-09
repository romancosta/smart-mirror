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
