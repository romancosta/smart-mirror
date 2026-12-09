// MMM-PiTemp: CPU temperature reader (fake sysfs) and its config.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const { TempReader, parseMilli, toF } = require(path.join(__dirname, "..", "modules", "MMM-PiTemp", "lib", "temp"));
const mmConfig = require(path.join(__dirname, "..", "config", "config.js"));

test("pitemp: parses sysfs millidegrees; rejects junk", () => {
	assert.equal(parseMilli("52582\n"), 52.582);
	assert.equal(Math.round(toF(52.582)), 127);
	for (const bad of ["", "abc", "999999", "-50000"]) assert.equal(parseMilli(bad), null, bad);
});

test("pitemp: keeps the last good reading when a read fails, and marks it stale", () => {
	let t = 0; let file = "48000";
	const r = new TempReader({ readFile: () => { if (file === null) throw Object.assign(new Error("gone"), { code: "ENOENT" }); return file; }, now: () => t });
	assert.equal(r.read().c, 48);
	assert.deepEqual(r.view(45000), { c: 48, stale: false });
	file = null; t = 15000;
	r.read();
	assert.deepEqual(r.view(45000), { c: 48, stale: true }, "fail soft: last value, stale");
	assert.equal(r.error, "ENOENT");
	file = "50000"; r.read();
	assert.deepEqual(r.view(45000), { c: 50, stale: false });
	const never = new TempReader({ readFile: () => { throw new Error("no sysfs"); } });
	never.read();
	assert.deepEqual(never.view(45000), { c: null, stale: true });
});

test("config: Pi temperature gauge sits right under the stock ticker, every 15 s, in °F, dial 30-85 °C", () => {
	const mods = mmConfig.modules;
	const i = mods.findIndex((m) => m.module === "MMM-PiTemp");
	assert.equal(mods[i - 1].module, "MMM-Stock");
	assert.equal(mods[i].position, mods[i - 1].position);
	assert.equal(mods[i].config.updateInterval, 15 * 1000);
	assert.equal(mods[i].config.units, "F");
	assert.deepEqual([mods[i].config.minC, mods[i].config.warnC, mods[i].config.maxC], [30, 75, 85]);
});

test("gauge: needle maps °C onto the dial (C end … H end), clamped; no reading parks it at C", () => {
	const G = require(path.join(__dirname, "..", "modules", "MMM-PiTemp", "gauge.js"));
	assert.equal(G.angleFor(40, 40, 85), -60);
	assert.equal(G.angleFor(85, 40, 85), 60);
	assert.equal(G.angleFor(62.5, 40, 85), 0, "midpoint points straight up");
	assert.equal(G.angleFor(20, 40, 85), -60);
	assert.equal(G.angleFor(99, 40, 85), 60);
	assert.equal(G.angleFor(null, 40, 85), -60);
	const L = G.layout(170, { minC: 40, maxC: 85, warnC: 75 });
	assert.equal(L.ticks.length, 5);
	assert.match(L.track, /^M [\d.]+ [\d.]+ A /);
	const start = (d) => d.split(" ").slice(1, 3).map(Number);
	assert.ok(start(L.danger)[0] > L.cx, "danger band starts right of centre (75 °C is past the midpoint)");
	assert.deepEqual(start(L.track), G.point(L.cx, L.cy, L.r, -60));
	assert.ok(L.h > L.cy);
});

test("gauge: scales with width (small dial keeps its proportions); 46 °C reads 115 °F", () => {
	const G = require(path.join(__dirname, "..", "modules", "MMM-PiTemp", "gauge.js"));
	const big = G.layout(170, { minC: 30, maxC: 85, warnC: 75 });
	const small = G.layout(100, { minC: 30, maxC: 85, warnC: 75 });
	assert.equal(small.k, 100 / 170);
	assert.ok(Math.abs(small.h / big.h - 100 / 170) < 0.02, "height shrinks with width");
	assert.ok(small.needleLen > 0 && small.needleLen < small.r);
	assert.equal(Math.round(toF(46)), 115);
	assert.ok(G.angleFor(38, 30, 85) > -60, "a cool idle Pi no longer pins the needle at C");
});
