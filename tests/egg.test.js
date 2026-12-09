// MMM-Egg: the stick figure's timeline and pose (pure), the phone command, and config.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const P = require(path.join(__dirname, "..", "modules", "MMM-Egg", "pose.js"));
const { Controller } = require(path.join(__dirname, "..", "modules", "MMM-Control", "lib", "controller"));
const mmConfig = require(path.join(__dirname, "..", "config", "config.js"));

const C = { screenW: 1080, figW: 189, speed: 260, stride: 357, pause: 0.5, turn: 0.45, raise: 0.5, hold: 2.2, lower: 0.45 };
const walkIn = (540 + 189) / 260;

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
	assert.ok(end.done && end.x >= 1080 + 189, "walks fully out of frame on the right");
	assert.ok(P.duration(C) > 8 && P.duration(C) < 12, `about 10 s (${P.duration(C).toFixed(1)})`);
});

test("egg pose: walking swings legs and arms; standing is straight; the finger only appears with the arm up", () => {
	const walk = P.skeleton({ view: "side", phase: Math.PI / 2, amp: 1, raise: 0 });
	assert.ok(walk.legL[2][0] > 5 && walk.legR[2][0] < -5, "stride: one foot ahead, one behind");
	assert.ok(walk.armL[2][0] < 0 && walk.armR[2][0] > 0, "arms swing opposite to the legs");
	const stand = P.skeleton({ view: "side", phase: 1, amp: 0, raise: 0 });
	assert.equal(stand.legL[2][0], stand.legR[2][0], "legs together when stopped");
	assert.equal(stand.legL[2][1], 0, "feet on the ground");
	const front = P.skeleton({ view: "front", phase: 0, amp: 0, raise: 0 });
	assert.equal(front.hand, null);
	const bird = P.skeleton({ view: "front", phase: 0, amp: 0, raise: 1 });
	assert.ok(bird.armR[2][1] < P.DIM.shoulderY, "hand raised above the shoulder");
	assert.equal(bird.armR[1][0], bird.armR[2][0], "forearm straight up");
	assert.equal(bird.hand.o, 1);
	assert.match(bird.hand.d, /^M [-\d.]+ [-\d.]+ L/);
	const ys = bird.hand.d.match(/-?\d+(\.\d+)?/g).map(Number).filter((_, i) => i % 2 === 1);
	assert.ok(Math.min(...ys) <= bird.armR[2][1] - 22, "middle finger well above the fist");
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
