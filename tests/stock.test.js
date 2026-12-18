// MMM-Stock tests: real Nasdaq responses (Phase 0) + synthetic variants for states we can't capture off-hours.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const lib = path.join(__dirname, "..", "modules", "MMM-Stock", "lib");
const market = require(path.join(lib, "market"));
const src = require(path.join(lib, "sources"));
const { StockStore } = require(path.join(lib, "store"));
const { parseEnv, loadEnv } = require(path.join(lib, "env"));
const mmConfig = require(path.join(__dirname, "..", "config", "config.js"));

const FX = path.join(__dirname, "fixtures", "stock");
const fx = (n) => JSON.parse(fs.readFileSync(path.join(FX, n), "utf8"));
const nasdaq = () => fx("nasdaq_info_UNH_premarket_2026-11-30.json");
const quiet = { warn () {}, error () {}, log () {} };
const ET = (s) => new Date(`${s}`); // callers pass explicit offsets

const CFG = {
	symbol: "UNH", name: "UNH", sources: ["nasdaq", "yahoo", "finnhub"], requestTimeout: 1000,
	intervals: { open: 60e3, pre: 120e3, after: 120e3, closed: 900e3 }, staleFactor: 3, staleMin: 300e3
};

/** fetch stand-in keyed by hostname; a function/Error/object per host. */
function mockFetch (byHost, calls = []) {
	return async (url) => {
		calls.push(url);
		const host = new URL(url).hostname;
		const h = byHost[host];
		if (h === undefined) throw new Error(`unmocked ${host}`);
		if (h instanceof Error) throw h;
		if (typeof h === "number") return { ok: false, status: h, json: async () => ({}) };
		return { ok: true, status: 200, json: async () => structuredClone(typeof h === "function" ? h(url) : h) };
	};
}

// ------------------------------------------------------------------ Nasdaq parsing (real data)
test("nasdaq (real pre-market capture): price, $ change, % change, status", () => {
	const q = src.parseNasdaq(nasdaq(), "UNH");
	assert.equal(q.price, 353.42);
	assert.equal(q.change, 2.01);
	assert.equal(q.changePct, 0.57);
	assert.equal(q.status, "pre");
	assert.equal(q.source, "nasdaq");
});

test("nasdaq: down moves are negative even if the feed sends an unsigned number", () => {
	const j = nasdaq();
	j.data.primaryData.netChange = "3.10"; j.data.primaryData.percentageChange = "0.88%"; j.data.primaryData.deltaIndicator = "down";
	const q = src.parseNasdaq(j, "UNH");
	assert.equal(q.change, -3.1);
	assert.equal(q.changePct, -0.88);
	j.data.primaryData.netChange = "-3.10"; j.data.primaryData.percentageChange = "-0.88%";
	assert.equal(src.parseNasdaq(j, "UNH").change, -3.1);
});

test("nasdaq status text maps to pre/open/after/closed", () => {
	const cases = { "Pre-Market": "pre", "Market Open": "open", "Open": "open", "After-Hours": "after", "Market Closed": "closed", "Closed": "closed", "": null };
	for (const [text, want] of Object.entries(cases)) assert.equal(src.mapStatus(text), want, text);
});

test("nasdaq errors: unknown symbol (real capture) and missing price", () => {
	assert.throws(() => src.parseNasdaq(fx("nasdaq_info_unknown_symbol.json"), "ZZZZZ"), /Symbol not exists/);
	const j = nasdaq(); j.data.primaryData.lastSalePrice = "N/A";
	assert.throws(() => src.parseNasdaq(j, "UNH"), /no price/);
});

// ------------------------------------------------------------------ other sources
test("yahoo parser computes change from previous close; finnhub parser reads c/d/dp", () => {
	const y = src.parseYahoo(fx("yahoo_chart_UNH_SYNTHETIC.json"), "UNH");
	assert.equal(y.price, 353.42);
	assert.ok(Math.abs(y.change - 1.17) < 1e-9);
	assert.ok(Math.abs(y.changePct - 0.3321) < 0.001);
	assert.equal(y.status, null);
	const f = src.parseFinnhub(fx("finnhub_quote_UNH_SYNTHETIC.json"), "UNH");
	assert.deepEqual([f.price, f.change, f.changePct], [353.42, 1.17, 0.3321]);
	assert.throws(() => src.parseFinnhub({ c: 0, d: null }, "X"), /no data/);
	assert.throws(() => src.parseYahoo({ chart: { result: null, error: { description: "Not Found" } } }, "X"), /Not Found/);
});

test("fallback chain: Nasdaq down → Yahoo used, status computed locally", async () => {
	const calls = [];
	const fetchImpl = mockFetch({ "api.nasdaq.com": 503, "query1.finance.yahoo.com": fx("yahoo_chart_UNH_SYNTHETIC.json") }, calls);
	const q = await src.fetchQuote(CFG, { fetchImpl, now: ET("2026-11-30T15:00:00Z") }); // 10:00 AM ET Monday
	assert.equal(q.source, "yahoo");
	assert.equal(q.status, "open");
	assert.equal(calls.length, 2);
});

test("fallback chain: Yahoo 429 on both hosts → Finnhub only when a key is present", async () => {
	const hosts = { "api.nasdaq.com": 500, "query1.finance.yahoo.com": 429, "query2.finance.yahoo.com": 429, "finnhub.io": fx("finnhub_quote_UNH_SYNTHETIC.json") };
	const calls = [];
	const now = ET("2026-11-30T15:00:00Z");
	await assert.rejects(src.fetchQuote(CFG, { fetchImpl: mockFetch(hosts, calls), now }), /nasdaq: HTTP 500; yahoo: HTTP 429/);
	assert.ok(!calls.some((u) => u.includes("finnhub")), "finnhub never called without a key");
	const q = await src.fetchQuote(CFG, { fetchImpl: mockFetch(hosts), finnhubKey: "test-key", now });
	assert.equal(q.source, "finnhub");
});

test("finnhub key is sent as a header, not in the URL", async () => {
	let seen;
	const fetchImpl = async (url, opts) => { seen = { url, opts }; return { ok: true, json: async () => fx("finnhub_quote_UNH_SYNTHETIC.json") }; };
	await src.fetchQuote({ ...CFG, sources: ["finnhub"] }, { fetchImpl, finnhubKey: "SECRET123" });
	assert.ok(!seen.url.includes("SECRET123"));
	assert.equal(seen.opts.headers["X-Finnhub-Token"], "SECRET123");
});

// ------------------------------------------------------------------ market calendar
test("market status across a trading day (EST, Mon 2026-11-30)", () => {
	const at = (utc) => market.marketStatus(ET(`2026-11-30T${utc}Z`));
	assert.equal(at("08:59:00"), "closed"); // 3:59 AM ET
	assert.equal(at("09:00:00"), "pre"); // 4:00 AM
	assert.equal(at("14:29:00"), "pre");
	assert.equal(at("14:30:00"), "open"); // 9:30 AM
	assert.equal(at("20:59:00"), "open");
	assert.equal(at("21:00:00"), "after"); // 4:00 PM
	assert.equal(at("00:59:00"), "closed", "Sunday evening in ET");
	assert.equal(market.marketStatus(ET("2026-12-01T00:59:00Z")), "after"); // 7:59 PM Mon
	assert.equal(market.marketStatus(ET("2026-12-01T01:00:00Z")), "closed"); // 8:00 PM
});

test("DST: EDT boundaries shift by an hour in UTC", () => {
	assert.equal(market.marketStatus(ET("2026-07-15T13:29:00Z")), "pre"); // 9:29 EDT
	assert.equal(market.marketStatus(ET("2026-07-15T13:30:00Z")), "open");
	assert.equal(market.marketStatus(ET("2026-07-15T20:00:00Z")), "after"); // 4:00 PM EDT
	assert.equal(market.marketStatus(ET("2026-07-16T00:00:00Z")), "closed"); // 8:00 PM EDT
});

test("NYSE holidays 2026–2027 (incl. observed rules) and early closes", () => {
	const h26 = market.holidays(2026);
	for (const d of ["2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25"]) assert.ok(h26.has(d), d);
	assert.equal(h26.size, 10);
	const h27 = market.holidays(2027);
	for (const d of ["2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24"]) assert.ok(h27.has(d), d);
	assert.ok(!market.holidays(2028).has("2028-01-01") && !h27.has("2027-12-31"), "Saturday New Year is not observed on the Friday before");
	assert.equal(market.isEarlyClose(2026, 10, 27), true, "day after Thanksgiving");
	assert.equal(market.isEarlyClose(2026, 11, 24), true, "Dec 24 2026 is a Thursday");
	assert.equal(market.isEarlyClose(2027, 11, 24), false, "Dec 24 2027 is the observed holiday itself");
	assert.equal(market.isEarlyClose(2026, 10, 30), false);
});

test("status on special days", () => {
	const s = (iso) => market.marketStatus(new Date(iso));
	assert.equal(s("2026-11-28T15:00:00Z"), "closed", "Saturday");
	assert.equal(s("2026-11-26T15:00:00Z"), "closed", "Thanksgiving");
	assert.equal(s("2026-11-27T17:59:00Z"), "open", "12:59 PM on the half day");
	assert.equal(s("2026-11-27T18:00:00Z"), "after", "1:00 PM half-day close");
	assert.equal(s("2026-11-27T22:00:00Z"), "closed", "5:00 PM: after-hours ends early on half days");
	assert.equal(s("2026-12-25T15:00:00Z"), "closed", "Christmas");
});

test("local calendar agrees with Nasdaq's own market-info (real capture, 2026-11-30)", () => {
	const d = fx("nasdaq_market_info_2026-11-30.json").data;
	assert.equal(d.isBusinessDay, true);
	assert.equal(d.mrktStatus, "PREMARKET");
	// Nasdaq's times are ET wall-clock (EST, UTC-5 on this date).
	const utc = (raw) => new Date(`${raw}-05:00`);
	assert.equal(market.marketStatus(new Date(utc(d.pmOpenRaw).getTime() + 60e3)), "pre");
	assert.equal(market.marketStatus(new Date(utc(d.openRaw).getTime() + 60e3)), "open");
	assert.equal(market.marketStatus(new Date(utc(d.closeRaw).getTime() + 60e3)), "after");
	assert.equal(market.marketStatus(new Date(utc(d.ahCloseRaw).getTime() + 60e3)), "closed");
	assert.equal(market.marketStatus(new Date(utc(d.pmOpenRaw).getTime() - 60e3)), "closed");
});

// ------------------------------------------------------------------ store / display
const GOOD_HOSTS = () => ({ "api.nasdaq.com": nasdaq() });
const PRE = ET("2026-11-30T14:00:00Z"); // 9:00 AM ET Monday = pre-market

test("view: formatted price, change, %, arrow, status label", async () => {
	const store = new StockStore(CFG, { fetchImpl: mockFetch(GOOD_HOSTS()), log: quiet });
	await store.refresh(PRE);
	const v = store.view(PRE);
	assert.deepEqual([v.price, v.change, v.changePct, v.arrow, v.direction, v.status, v.statusLabel, v.stale],
		["$353.42", "+2.01", "+0.57%", "▲", "up", "pre", "PRE-MARKET", false]);
});

test("view: down day formats with a true minus and ▼; open/after/closed labels", async () => {
	const j = nasdaq();
	Object.assign(j.data.primaryData, { lastSalePrice: "$1,234.50", netChange: "-12.30", percentageChange: "-0.99%", deltaIndicator: "down" });
	for (const [text, label] of [["Market Open", "MARKET OPEN"], ["After-Hours", "AFTER-HOURS"], ["Market Closed", "MARKET CLOSED"]]) {
		j.data.marketStatus = text;
		const store = new StockStore(CFG, { fetchImpl: mockFetch({ "api.nasdaq.com": j }), log: quiet });
		await store.refresh(PRE);
		const v = store.view(PRE);
		assert.deepEqual([v.price, v.change, v.changePct, v.arrow, v.statusLabel], ["$1,234.50", "−12.30", "−0.99%", "▼", label]);
	}
});

test("refresh cadence follows market state", () => {
	const store = new StockStore(CFG, { fetchImpl: mockFetch({}), log: quiet });
	assert.equal(store.nextDelay(ET("2026-11-30T16:00:00Z")), 60e3, "open");
	assert.equal(store.nextDelay(PRE), 120e3, "pre");
	assert.equal(store.nextDelay(ET("2026-11-30T22:00:00Z")), 120e3, "after");
	assert.equal(store.nextDelay(ET("2026-11-29T16:00:00Z")), 900e3, "weekend");
});

test("fail soft: outage keeps the last quote, goes stale after 3 missed intervals, never blank", async () => {
	let down = false;
	const nas = mockFetch(GOOD_HOSTS());
	const fetchImpl = async (u) => { if (down) throw new Error("ENETUNREACH"); return nas(u); };
	const store = new StockStore(CFG, { fetchImpl, log: quiet });
	await store.refresh(PRE);
	down = true;
	await store.refresh(new Date(PRE.getTime() + 120e3));
	assert.equal(store.view(new Date(PRE.getTime() + 121e3)).stale, false, "one missed refresh isn't flagged");
	const later = new Date(PRE.getTime() + 7 * 60e3); // > max(5 min, 3×2 min)
	const v = store.view(later);
	assert.equal(v.stale, true);
	assert.equal(v.price, "$353.42", "last good price still shown");
});

test("stale quote reports the CURRENT session from the calendar, not the cached one", async () => {
	const j = nasdaq(); j.data.marketStatus = "Market Open"; // cached "open"…
	const store = new StockStore(CFG, { fetchImpl: mockFetch({ "api.nasdaq.com": j }), log: quiet });
	await store.refresh(ET("2026-11-30T16:00:00Z"));
	const v = store.view(ET("2026-12-01T01:30:00Z")); // …but it's 8:30 PM ET now
	assert.equal(v.stale, true);
	assert.equal(v.status, "closed");
});

test("first-ever failure shows a retry message, not a blank; closed market tolerates 45 min", async () => {
	const dead = new StockStore(CFG, { fetchImpl: mockFetch({ "api.nasdaq.com": 500, "query1.finance.yahoo.com": 500, "query2.finance.yahoo.com": 500 }), log: quiet });
	await dead.refresh(PRE);
	assert.equal(dead.view(PRE).message, "Quote unavailable — retrying");
	const sat = ET("2026-11-28T16:00:00Z");
	const store = new StockStore(CFG, { fetchImpl: mockFetch(GOOD_HOSTS()), log: quiet });
	await store.refresh(sat);
	assert.equal(store.view(new Date(sat.getTime() + 40 * 60e3)).stale, false);
	assert.equal(store.view(new Date(sat.getTime() + 50 * 60e3)).stale, true);
});

test("disk cache survives a restart (shown immediately; stale until refreshed if old)", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stk-"));
	const cacheFile = path.join(dir, "c.json");
	await new StockStore(CFG, { fetchImpl: mockFetch(GOOD_HOSTS()), cacheFile, log: quiet }).refresh(PRE);
	const reborn = new StockStore(CFG, { fetchImpl: mockFetch({}), cacheFile, log: quiet });
	assert.equal(reborn.view(new Date(PRE.getTime() + 60e3)).price, "$353.42");
	// From before this start: faded with "Waiting to update" even if it looks recent (the clock may still be wrong after a power cut).
	const v = reborn.view(new Date(PRE.getTime() + 60e3));
	assert.deepEqual([v.stale, v.staleText], [true, "Waiting to update"]);
	assert.equal(reborn.view(new Date(PRE.getTime() + 3600e3)).stale, true);
	fs.rmSync(dir, { recursive: true });
});

// ------------------------------------------------------------------ .env + config
test(".env parsing: comments, quotes, export; real env vars win; missing file is fine", () => {
	const parsed = parseEnv("# c\nFINNHUB_API_KEY=abc123\nexport OTHER=\"q v\"\nEMPTY=\n");
	assert.deepEqual(parsed, { FINNHUB_API_KEY: "abc123", OTHER: "q v", EMPTY: "" });
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "env-"));
	fs.writeFileSync(path.join(dir, ".env"), "FINNHUB_API_KEY=fromfile\n");
	assert.equal(loadEnv([path.join(dir, ".env")], {}).FINNHUB_API_KEY, "fromfile");
	assert.equal(loadEnv([path.join(dir, ".env")], { FINNHUB_API_KEY: "fromenv" }).FINNHUB_API_KEY, "fromenv");
	assert.deepEqual(loadEnv([path.join(dir, "nope")], {}), {});
	fs.rmSync(dir, { recursive: true });
});

test("config: UNH ticker lives in config, nothing hard-coded; .env is gitignored", () => {
	const m = mmConfig.modules.find((x) => x.module === "MMM-Stock");
	assert.equal(m.config.symbol, "UNH");
	assert.deepEqual(m.config.sources, ["nasdaq", "yahoo", "finnhub"]);
	const ignore = fs.readFileSync(path.join(__dirname, "..", ".gitignore"), "utf8");
	assert.match(ignore, /^\.env$/m);
	assert.doesNotMatch(JSON.stringify(m), /api[_-]?key|token/i);
});

// ------------------------------------------------------------------ several tickers + mini chart (layout B)
const { stockList } = require(path.join(lib, "list"));

test("list: config `symbols` (up to 5, deduped, validated) or the older single `symbol`", () => {
	assert.deepEqual(stockList({ symbol: "UNH" }).map((x) => x.symbol), ["UNH"]);
	assert.deepEqual(stockList({ symbol: "UNH", symbols: ["mod", "AAPL", "aapl", "bad sym", "SPY", "NVDA", "TSLA", "IBM"] }).map((x) => x.symbol), ["MOD", "AAPL", "SPY", "NVDA", "TSLA"]);
	assert.deepEqual(stockList({ symbols: [] , symbol: "SPY", assetClass: "etf" }), [{ symbol: "SPY", assetClass: "etf" }]);
});

// SYNTHETIC: follows Yahoo's v8 chart shape (indicators.quote[0].close, meta.chartPreviousClose); Yahoo blocks the build environment.
const yahooIntraday = (closes, prev = 100) => ({ chart: { result: [{ meta: { chartPreviousClose: prev }, timestamp: closes.map((_, i) => 1796040000 + i * 300), indicators: { quote: [{ close: closes }] } }], error: null } });

test("mini chart: Yahoo intraday closes (nulls skipped, thinned to ≤80 points keeping the latest); Nasdaq chart as fallback", async () => {
	const closes = Array.from({ length: 200 }, (_, i) => (i === 5 ? null : 100 + i / 10));
	const y = src.parseYahooIntraday(yahooIntraday(closes, 99.5));
	assert.equal(y.prevClose, 99.5);
	assert.equal(y.points.length, 80);
	assert.equal(y.points.at(-1), 100 + 199 / 10);
	assert.throws(() => src.parseYahooIntraday({ chart: { result: null, error: { description: "Not Found" } } }), /no intraday/);
	// SYNTHETIC Nasdaq /chart shape: data.chart [{x, y}], data.previousClose "$…"
	const n = src.parseNasdaqIntraday({ data: { previousClose: "$1,010.00", chart: [{ x: 1, y: 1000 }, { x: 2, y: 1012.5 }] } });
	assert.deepEqual(n, { points: [1000, 1012.5], prevClose: 1010 });
	const calls = [];
	const sp = await src.fetchIntraday({ symbol: "SPY", assetClass: "etf" }, { fetchImpl: mockFetch({ "query1.finance.yahoo.com": 429, "query2.finance.yahoo.com": 429, "api.nasdaq.com": { data: { previousClose: "$5", chart: [{ y: 5 }, { y: 6 }] } } }, calls) });
	assert.deepEqual(sp.points, [5, 6]);
	assert.match(calls.at(-1), /SPY\/chart\?assetclass=etf/);
});

test("store: mini chart refreshed at most every 5 min, not all night once closed, a failure keeps the old line, a ticker change drops it", async () => {
	let yahooUp = true, hits = 0;
	const fetchImpl = mockFetch({
		"api.nasdaq.com": (u) => (/\/chart/.test(u) ? {} : nasdaq()),
		"query1.finance.yahoo.com": () => { hits++; if (!yahooUp) throw new Error("down"); return yahooIntraday([1, 2, 3], 2); },
		"query2.finance.yahoo.com": () => { throw new Error("down"); }
	});
	const store = new StockStore(CFG, { fetchImpl, log: quiet });
	await store.refresh(PRE);
	assert.equal(hits, 0, "the quote never waits for the mini chart");
	await store.refreshSpark(PRE);
	assert.deepEqual(store.view(PRE).spark, { points: [1, 2, 3], prevClose: 2 });
	await store.refreshSpark(new Date(PRE.getTime() + 60e3));
	assert.equal(hits, 1, "not refetched within 5 min");
	yahooUp = false;
	await store.refreshSpark(new Date(PRE.getTime() + 6 * 60e3));
	assert.equal(hits, 2);
	assert.deepEqual(store.view(PRE).spark.points, [1, 2, 3], "old line kept on failure");
	const NIGHT = ET("2026-11-30T23:00:00-05:00"); // Monday 11 PM ET: closed
	yahooUp = true;
	await store.refreshSpark(NIGHT); // last try was 9:06 AM: > 6 h ago, so one fetch
	await store.refreshSpark(new Date(NIGHT.getTime() + 60 * 60e3));
	assert.equal(hits, 3, "closed: one refetch, then quiet");
	store.setSymbol({ symbol: "AAPL" });
	assert.ok(!store.view(PRE).spark, "line of the old ticker dropped");
	const off = new StockStore({ ...CFG, spark: false }, { fetchImpl, log: quiet });
	await off.refreshSpark(PRE);
	assert.equal(hits, 3, "spark: false never fetches the line");
});
