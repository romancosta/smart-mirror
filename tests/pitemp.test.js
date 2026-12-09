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

test("config: Pi temperature sits right under the stock ticker, every 15 s, in °F", () => {
	const mods = mmConfig.modules;
	const i = mods.findIndex((m) => m.module === "MMM-PiTemp");
	assert.equal(mods[i - 1].module, "MMM-Stock");
	assert.equal(mods[i].position, mods[i - 1].position);
	assert.equal(mods[i].config.updateInterval, 15 * 1000);
	assert.equal(mods[i].config.units, "F");
});
