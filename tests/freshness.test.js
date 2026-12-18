// Shared "out of date" wording + quick retry after a failure (stocks, sports schedules, team panel).
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const { ageText, staleText, retryDelay } = require(path.join(__dirname, "..", "modules", "MMM-Control", "lib", "freshness"));
const { StockStore } = require(path.join(__dirname, "..", "modules", "MMM-Stock", "lib", "store"));
const { TeamStore } = require(path.join(__dirname, "..", "modules", "MMM-TeamSchedule", "lib", "store"));

const quiet = { warn () {}, error () {}, log () {} };
const NOW = new Date("2026-12-17T23:50:00Z");

test("age wording", () => {
	assert.equal(ageText(20e3), "1 min");
	assert.equal(ageText(40 * 60e3), "40 min");
	assert.equal(ageText(5 * 3600e3), "5 h");
	assert.equal(ageText(5 * 86400e3), "5 days");
});

test("stale line: none when fresh, 'Waiting to update' before the first refresh of a start, age after that", () => {
	assert.equal(staleText({ stale: false, sessionOk: true, lastSuccess: NOW.toISOString(), now: NOW }), null);
	assert.equal(staleText({ stale: true, sessionOk: false, lastSuccess: "2026-12-12T00:00:00Z", now: NOW }), "Waiting to update");
	assert.equal(staleText({ stale: true, sessionOk: true, lastSuccess: new Date(NOW - 3 * 3600e3).toISOString(), now: NOW }), "Not updating · last update 3 h ago");
});

test("retry pacing: 30 s, 1 min, 2 min … capped at the normal interval, normal again after a success", () => {
	assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((f) => retryDelay(f, 900e3)), [900e3, 30e3, 60e3, 120e3, 240e3, 480e3, 900e3]);
	assert.equal(retryDelay(3, 60e3), 60e3);
});

test("stocks: a failed fetch is retried in 30 s, not the normal 15 min", async () => {
	const cfg = { symbol: "UNH", name: "UNH", sources: ["nasdaq"], requestTimeout: 1000, intervals: { open: 60e3, pre: 120e3, after: 120e3, closed: 900e3 }, staleFactor: 3, staleMin: 300e3 };
	const store = new StockStore(cfg, { fetchImpl: async () => { throw new Error("fetch failed"); }, log: quiet });
	const sat = new Date("2026-12-19T17:00:00Z"); // market closed
	assert.equal(store.nextDelay(sat), 900e3);
	await store.refresh(sat);
	assert.equal(store.nextDelay(sat), 30e3);
	await store.refresh(sat);
	assert.equal(store.nextDelay(sat), 60e3);
});

test("sports: a failed round is retried in 30 s; rows carry the stale line", async () => {
	const cfg = { teams: [{ name: "Heat", sport: "basketball", league: "nba", id: 14 }], timeZone: "America/New_York", updateInterval: 900e3, liveUpdateInterval: 120e3, liveWindow: 1800e3, staleAfter: 3600e3, requestTimeout: 1000 };
	const store = new TeamStore(cfg, { fetchImpl: async () => { throw new Error("fetch failed"); }, log: quiet });
	await store.refreshAll(NOW);
	assert.equal(store.nextDelay(NOW), 30e3);
	// last-good data from an earlier run, then failing: faded with "Waiting to update"
	const key = "basketball/nba/14";
	store.state[key] = { events: [], lastSuccess: "2026-12-12T00:00:00Z", lastAttempt: NOW.toISOString(), lastError: "fetch failed" };
	const row = store.rows(NOW)[0];
	assert.deepEqual([row.stale, row.staleText], [true, "Waiting to update"]);
	// refreshed earlier in this run, failing since: shows its age
	store.fresh.add(key);
	store.state[key].lastSuccess = new Date(NOW - 2 * 3600e3).toISOString();
	assert.equal(store.rows(NOW)[0].staleText, "Not updating · last update 2 h ago");
});
