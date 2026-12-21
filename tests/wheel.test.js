// Sketch wheel: the sketch list, saved settings, the phone command (Controller.wheelAction), the voice tools and config.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const W = require(path.join(ROOT, "modules", "MMM-Wheel", "sketches.js"));
const settings = require(path.join(ROOT, "modules", "MMM-Control", "lib", "settings"));
const { Controller, WHEEL_SPIN_MS, WHEEL_OPEN_MS } = require(path.join(ROOT, "modules", "MMM-Control", "lib", "controller"));
const voice = require(path.join(ROOT, "modules", "MMM-Control", "lib", "voice"));
const mmConfig = require(path.join(ROOT, "config", "config.js"));
const quiet = { warn () {}, error () {}, log () {} };

function controller (over = {}) {
	const emitted = [];
	let t = 1_000_000;
	const c = new Controller({
		config: { panelSeconds: 60, brightnessMin: 10, wheelMinutes: 10 }, wheel: true, log: quiet,
		settingsFile: path.join(fs.mkdtempSync(path.join(os.tmpdir(), "wheel-")), "s.json"),
		fetchQuote: async () => ({}), emit: (n, p) => emitted.push([n, p]), now: () => t, random: () => 0, ...over
	});
	return { c, emitted, advance: (ms) => { t += ms; } };
}
const wheelActions = (emitted) => emitted.filter(([n, p]) => n === "CONTROL_ACTION" && p.kind === "wheel").map(([, p]) => p);

test("sketches: 84 sketches over 3 seasons, unique ids, every one named", () => {
	assert.equal(W.SKETCHES.length, 84);
	assert.deepEqual(W.SEASONS, [1, 2, 3]);
	assert.equal(new Set(W.SKETCHES.map((s) => s.id)).size, W.SKETCHES.length);
	assert.deepEqual(W.byId("2.2.2"), { id: "2.2.2", season: 2, episode: 2, title: "They have a cake shop there, Susan, where the cakes just look stunning.", name: "Dan Flashes" });
	assert.equal(W.byId("9.9.9"), null);
});

test("settings: wheel keeps only known seasons and sketch ids, never an empty season list", () => {
	const s = settings.sanitize({ wheel: { seasons: [3, 9, "1", 1], noRepeats: "yes", used: ["1.1.1", "1.1.1", "../x", "9.1.1"], last: "toString" } }).wheel;
	assert.deepEqual(s, { seasons: [1, 3], noRepeats: false, used: ["1.1.1"], last: null });
	assert.deepEqual(settings.sanitize({ wheel: { seasons: [] } }).wheel.seasons, [1, 2, 3]);
});

test("wheel: open, spin (lands on the pick after the fade-in + spin), refuses while turning, closes", () => {
	const { c, emitted, advance } = controller();
	assert.equal(c.state().wheel.open, false);
	const r = c.wheelAction({ action: "spin" }); // closed: it comes up first
	assert.equal(r.landsInMs, WHEEL_OPEN_MS + WHEEL_SPIN_MS);
	assert.equal(r.landed, "Both Ways (season 1, episode 1)"); // random() = 0 → first sketch
	const [v] = wheelActions(emitted);
	assert.equal(v.open, true);
	assert.equal(v.ids.length, 84);
	assert.deepEqual(v.spin, { pick: "1.1.1", delayMs: WHEEL_OPEN_MS, ms: WHEEL_SPIN_MS });
	assert.throws(() => c.wheelAction({ action: "spin" }), /still spinning/);
	assert.throws(() => c.wheelAction({ action: "seasons", value: [1] }), /still spinning/);
	advance(r.landsInMs);
	assert.equal(c.wheelAction({ action: "spin" }).landsInMs, WHEEL_SPIN_MS, "already up: no fade-in wait");
	assert.deepEqual(c.state().wheel.last, { name: "Both Ways", season: 1, episode: 1 });
	advance(WHEEL_SPIN_MS + 10 * 60 * 1000);
	assert.equal(c.state().wheel.open, false, "closes itself after wheelMinutes");
	c.wheelAction({ action: "open" });
	c.wheelAction({ action: "close" });
	assert.equal(wheelActions(emitted).at(-1).open, false);
});

test("wheel: seasons and no repeats shape the pool; a used-up wheel refills itself", () => {
	const { c, advance } = controller({ random: () => 0.999 });
	assert.throws(() => c.wheelAction({ action: "seasons", value: [] }), /at least one/);
	assert.throws(() => c.wheelAction({ action: "seasons", value: [4] }), /at least one/);
	c.wheelAction({ action: "seasons", value: [3] });
	c.wheelAction({ action: "no_repeats", value: true });
	assert.deepEqual([c.state().wheel.left, c.state().wheel.total], [27, 27]);
	for (let i = 0; i < 27; i++) {
		const r = c.wheelAction({ action: "spin" });
		assert.match(r.landed, /season 3/);
		advance(r.landsInMs);
	}
	assert.equal(c.state().wheel.left, 0);
	assert.match(c.wheelAction({ action: "spin" }).message, /full again/);
	advance(WHEEL_SPIN_MS);
	c.wheelAction({ action: "reset" });
	assert.equal(c.state().wheel.left, 27);
	assert.equal(c.state().wheel.last, null);
	assert.throws(() => c.wheelAction({ action: "nope" }), /Bad value/);
	assert.throws(() => controller({ wheel: false }).c.wheelAction({ action: "open" }), /isn't set up/);
});

test("voice: wheel tools only when configured; spin answers once the wheel has stopped", async () => {
	const { c } = controller();
	const names = voice.tools(c).map((x) => x.name);
	assert.ok(names.includes("show_sketch_wheel") && names.includes("spin_sketch_wheel"));
	assert.ok(!voice.tools(controller({ wheel: false }).c).some((x) => x.name.includes("wheel")));
	for (const x of voice.tools(c)) assert.deepEqual(x.input_schema.required, Object.keys(x.input_schema.properties));
	const waited = [];
	const r = await voice.run(c, "spin_sketch_wheel", {}, async (ms) => { waited.push(ms); });
	assert.deepEqual(r, { ok: true, message: "It landed on Both Ways (season 1, episode 1)." });
	assert.deepEqual(waited, [WHEEL_OPEN_MS + WHEEL_SPIN_MS]);
	assert.match(voice.status(c), /sketch wheel shown/);
	assert.equal((await voice.run(c, "show_sketch_wheel", { show: false })).ok, true);
	assert.match(voice.status(c), /sketch wheel hidden/);
});

test("config: MMM-Wheel is on, with no screen position", () => {
	const m = mmConfig.modules.find((x) => x.module === "MMM-Wheel");
	assert.ok(m && !m.disabled);
	assert.equal(m.position, undefined);
});
