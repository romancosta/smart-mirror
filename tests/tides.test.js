// MMM-Tides tests: real NOAA responses for station 8722979 (Phase 0 / Phase 3 captures).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const lib = path.join(__dirname, "..", "modules", "MMM-Tides", "lib");
const noaa = require(path.join(lib, "noaa"));
const { TideStore } = require(path.join(lib, "store"));
const mmConfig = require(path.join(__dirname, "..", "config", "config.js"));

const fx = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "noaa", n), "utf8"));
const quiet = { warn () {}, error () {}, log () {} };
const CFG = {
	station: "8722979", stationName: "Hollywood Beach", datum: "MLLW", units: "english", timeZone: "America/New_York", days: 2,
	showLows: true, updateInterval: 6 * 3600e3, retryInterval: 600e3, staleAfter: 24 * 3600e3, requestTimeout: 1000
};
const T = (s) => new Date(s); // explicit offsets: EST = -05:00

function mockFetch (body, calls = []) {
	return async (url) => {
		calls.push(url);
		if (body instanceof Error) throw body;
		if (typeof body === "number") return { ok: false, status: body, json: async () => ({}) };
		return { ok: true, status: 200, json: async () => structuredClone(body) };
	};
}

test("request URL carries exactly the required NOAA parameters", () => {
	const u = new URL(noaa.buildUrl(CFG, T("2026-11-30T14:00:00Z")));
	assert.equal(u.origin + u.pathname, "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter");
	const p = Object.fromEntries(u.searchParams);
	assert.deepEqual(p, {
		product: "predictions", application: "smart_mirror", station: "8722979", begin_date: "20261130", range: "48",
		datum: "MLLW", time_zone: "lst_ldt", units: "english", interval: "hilo", format: "json"
	});
});

test("begin_date uses the configured timezone, not UTC (9 PM ET is already tomorrow in UTC)", () => {
	const u = new URL(noaa.buildUrl(CFG, T("2026-12-01T02:30:00Z"))); // Nov 30 9:30 PM ET
	assert.equal(u.searchParams.get("begin_date"), "20261130");
});

test("parse real response: 4 events/day, H/L typed, heights in feet", () => {
	const ev = noaa.parsePredictions(fx("hilo_8722979_48h_2026-11-30.json"));
	assert.equal(ev.length, 8);
	assert.deepEqual(ev.slice(0, 4).map((e) => [e.hhmm, e.type, e.height]), [["01:23", "H", 2.404], ["08:24", "L", 0.275], ["13:58", "H", 2.466], ["21:03", "L", 0.383]]);
});

test("parse errors: NOAA error body (real), empty, garbage rows", () => {
	assert.throws(() => noaa.parsePredictions(fx("error_bad_station.json")), /not a valid station/);
	assert.throws(() => noaa.parsePredictions({ predictions: [] }), /empty/);
	assert.throws(() => noaa.parsePredictions({}), /unexpected/);
	assert.equal(noaa.parsePredictions({ predictions: [{ t: "bad", v: "1", type: "H" }, { t: "2026-11-30 01:23", v: "x", type: "H" }, { t: "2026-11-30 01:23", v: "2.0", type: "H" }] }).length, 1);
});

test("12-hour formatting incl. midnight and noon", () => {
	assert.deepEqual(["00:05", "01:23", "12:00", "12:30", "13:58", "23:59"].map(noaa.time12), ["12:05 AM", "1:23 AM", "12:00 PM", "12:30 PM", "1:58 PM", "11:59 PM"]);
});

const events = () => noaa.parsePredictions(fx("hilo_8722979_48h_2026-11-30.json"));

test("morning: today's highs, first is past or upcoming flag, lows listed", () => {
	const s = noaa.summarize(events(), T("2026-11-30T09:00:00Z"), CFG); // 4:00 AM ET
	assert.deepEqual(s.highs, [{ time: "1:23 AM", height: "2.4 ft", past: true }, { time: "1:58 PM", height: "2.5 ft", past: false }]);
	assert.deepEqual(s.lows.map((l) => l.time), ["8:24 AM", "9:03 PM"]);
	assert.equal(s.nextHigh, null);
	assert.equal(s.covered, true);
});

test("evening: all of today's highs passed → shows tomorrow's first high", () => {
	const s = noaa.summarize(events(), T("2026-12-01T01:00:00Z"), CFG); // 8:00 PM ET Nov 30
	assert.ok(s.highs.every((h) => h.past));
	assert.deepEqual(s.nextHigh, { time: "2:28 AM", height: "2.3 ft", past: false, day: "Tomorrow" });
});

test("rollover at midnight: tomorrow's data becomes 'today'", () => {
	const s = noaa.summarize(events(), T("2026-12-01T05:30:00Z"), CFG); // 12:30 AM ET Dec 1
	assert.deepEqual(s.highs.map((h) => h.time), ["2:28 AM", "2:56 PM"]);
	assert.deepEqual(s.lows.map((l) => l.time), ["9:30 AM", "10:06 PM"]);
});

test("a day with a single high (diurnal/odd days) and metric units", () => {
	const ev = noaa.parsePredictions({ predictions: [{ t: "2026-11-30 05:10", v: "0.9", type: "H" }, { t: "2026-11-30 12:00", v: "0.1", type: "L" }] });
	const s = noaa.summarize(ev, T("2026-11-30T09:00:00Z"), { ...CFG, units: "metric" }); // 4:00 AM ET
	assert.deepEqual(s.highs, [{ time: "5:10 AM", height: "0.9 m", past: false }]);
});

test("DST: begin_date and 'past' use wall-clock time in ET across the fall-back day", () => {
	const ev = noaa.parsePredictions({ predictions: [{ t: "2026-11-01 00:40", v: "2.2", type: "H" }, { t: "2026-11-01 13:10", v: "2.3", type: "H" }] });
	// 2026-11-01 17:30Z = 12:30 PM EST (after the 2 AM fall-back)
	const s = noaa.summarize(ev, T("2026-11-01T17:30:00Z"), CFG);
	assert.deepEqual(s.highs.map((h) => h.past), [true, false]);
});

// ------------------------------------------------------------------ store
const NOW = T("2026-11-30T14:00:00Z");

test("store fetches once, then only when needed (interval, midnight rollover, failures back off)", async () => {
	const calls = [];
	const body = fx("hilo_8722979_48h_2026-11-30.json");
	const store = new TideStore(CFG, { fetchImpl: mockFetch(body, calls), log: quiet });
	assert.equal(store.needsRefresh(NOW), true);
	await store.refresh(NOW);
	assert.equal(calls.length, 1);
	assert.equal(store.needsRefresh(T("2026-11-30T19:59:00Z")), false, "same day, just under 6h");
	assert.equal(store.needsRefresh(T("2026-11-30T20:00:00Z")), true, "6 h elapsed");
	// Rollover, isolated from the interval: with a long interval only coverage of 'today' matters.
	const long = new TideStore({ ...CFG, updateInterval: 100 * 3600e3 }, { fetchImpl: mockFetch(body), log: quiet });
	await long.refresh(NOW);
	assert.equal(long.needsRefresh(T("2026-12-01T05:10:00Z")), false, "Dec 1 00:10 ET: tomorrow was already fetched → covered");
	assert.equal(long.needsRefresh(T("2026-12-02T05:10:00Z")), true, "Dec 2 not covered → refetch at rollover");
});

test("fail soft: failures keep cached predictions; retry spacing; stale only when we can't vouch", async () => {
	const good = mockFetch(fx("hilo_8722979_48h_2026-11-30.json"));
	let down = false;
	const fetchImpl = async (u) => { if (down) throw new Error("ETIMEDOUT"); return good(u); };
	const store = new TideStore(CFG, { fetchImpl, log: quiet });
	await store.refresh(NOW);
	down = true;
	const t2 = T("2026-11-30T20:10:00Z");
	await store.refresh(t2);
	assert.equal(store.needsRefresh(new Date(t2.getTime() + 60e3)), false, "retry interval respected");
	assert.equal(store.needsRefresh(new Date(t2.getTime() + 11 * 60e3)), true);
	let v = store.view(t2);
	assert.equal(v.loaded, true);
	assert.equal(v.stale, false, "tide predictions are deterministic: a few hours old is still right");
	assert.deepEqual(v.highs.map((h) => h.time), ["1:23 AM", "1:58 PM"]);
	v = store.view(T("2026-12-01T20:00:00Z")); // next day: cache covers Dec 1 but failing > 24 h
	assert.equal(v.loaded, true);
	assert.equal(v.stale, true);
	v = store.view(T("2026-12-03T15:00:00Z")); // cache no longer covers today
	assert.equal(v.loaded, false);
	assert.equal(v.stale, true);
	assert.match(v.message, /unavailable/);
});

test("first-ever failure (HTTP 500) shows a retry message, not a blank", async () => {
	const store = new TideStore(CFG, { fetchImpl: mockFetch(500), log: quiet });
	assert.equal(store.view(NOW).message, "Loading…");
	await store.refresh(NOW);
	const v = store.view(NOW);
	assert.equal(v.stale, true);
	assert.match(v.message, /unavailable/);
});

test("disk cache: restart shows today's tides immediately with no network", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tide-"));
	const cacheFile = path.join(dir, "c.json");
	await new TideStore(CFG, { fetchImpl: mockFetch(fx("hilo_8722979_48h_2026-11-30.json")), cacheFile, log: quiet }).refresh(NOW);
	const reborn = new TideStore(CFG, { fetchImpl: mockFetch(500), cacheFile, log: quiet });
	const v = reborn.view(T("2026-11-30T15:00:00Z"));
	assert.equal(v.loaded, true);
	assert.deepEqual(v.highs.map((h) => h.time), ["1:23 AM", "1:58 PM"]);
	fs.rmSync(dir, { recursive: true });
});

test("config: NOAA station, datum, units and tz are in config; positions avoid the reflection zone", () => {
	const m = mmConfig.modules.find((x) => x.module === "MMM-Tides");
	assert.equal(m.config.station, "8722979");
	assert.equal(m.config.datum, "MLLW");
	assert.equal(m.config.units, "english");
	assert.equal(m.config.timeZone, "America/New_York");
	assert.equal(m.position, "bottom_left");
});
