/* Quote sources, tried in order: Nasdaq (no key) → Yahoo (no key) → Finnhub (free key, optional). Each parser
 * is pure (JSON in → normalised quote out) so it can be unit-tested against saved responses. */
"use strict";

const { marketStatus } = require("./market");

const BROWSER_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

const num = (s) => {
	const n = Number(String(s ?? "").replace(/[$,%+\s]/g, ""));
	return Number.isFinite(n) && String(s ?? "").trim() !== "" ? n : null;
};

/** Map Nasdaq's marketStatus text ("Pre-Market", "Market Open", "After-Hours", "Market Closed") to pre|open|after|closed. */
function mapStatus (text) {
	const t = String(text || "").toLowerCase();
	if (/pre/.test(t)) return "pre";
	if (/after|post/.test(t)) return "after";
	if (/clos/.test(t)) return "closed";
	if (/open|regular/.test(t)) return "open";
	return null;
}

/** Normalised quote shape. change/changePct are signed numbers; status is pre|open|after|closed. */
function quote (symbol, source, { price, change, changePct, status, asOfText = null, asOf = null, name = null }) {
	return { symbol, source, price, change, changePct, status, asOfText, asOf, name };
}

function parseNasdaq (json, symbol) {
	const err = json && json.status && json.status.bCodeMessage && json.status.bCodeMessage[0];
	if (!json || !json.data || !json.data.primaryData) throw new Error(`nasdaq: ${err ? err.errorMessage : "no data"}`);
	const p = json.data.primaryData;
	const price = num(p.lastSalePrice);
	let change = num(p.netChange);
	let pct = num(p.percentageChange);
	if (price === null) throw new Error("nasdaq: no price");
	const down = String(p.deltaIndicator || "").toLowerCase() === "down";
	if (change !== null && down && change > 0) change = -change;
	if (pct !== null && down && pct > 0) pct = -pct;
	if (change === null) change = 0;
	if (pct === null) pct = 0;
	return quote(symbol, "nasdaq", {
		price, change, changePct: pct,
		status: mapStatus(json.data.marketStatus),
		asOfText: p.lastTradeTimestamp || null,
		name: json.data.companyName || null
	});
}

function parseYahoo (json, symbol) {
	const r = json && json.chart && json.chart.result && json.chart.result[0];
	if (!r || !r.meta) throw new Error(`yahoo: ${(json && json.chart && json.chart.error && json.chart.error.description) || "no data"}`);
	const m = r.meta;
	const price = num(m.regularMarketPrice);
	const prev = num(m.chartPreviousClose ?? m.previousClose);
	if (price === null || prev === null || prev === 0) throw new Error("yahoo: missing price/previous close");
	const change = price - prev;
	return quote(symbol, "yahoo", {
		price, change, changePct: (change / prev) * 100,
		status: null, // not in the chart payload → computed locally
		asOf: m.regularMarketTime ? new Date(m.regularMarketTime * 1000).toISOString() : null
	});
}

function parseFinnhub (json, symbol) {
	if (!json || typeof json.c !== "number" || json.c === 0) throw new Error("finnhub: no data (bad symbol or key?)");
	return quote(symbol, "finnhub", {
		price: json.c, change: json.d ?? json.c - json.pc, changePct: json.dp ?? 0,
		status: null,
		asOf: json.t ? new Date(json.t * 1000).toISOString() : null
	});
}

async function getJson (url, fetchImpl, timeoutMs, headers = {}) {
	const res = await fetchImpl(url, { headers: { Accept: "application/json", "User-Agent": BROWSER_UA, ...headers }, signal: AbortSignal.timeout(timeoutMs) });
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	return res.json();
}

const SOURCES = {
	// Nasdaq files ETFs under a different asset class ("Symbol not exists" with assetclass=stocks), so try both,
	// the configured/last-known class first.
	nasdaq: async (symbol, ctx) => {
		const classes = ctx.assetClass === "etf" ? ["etf", "stocks"] : ["stocks", "etf"];
		let lastErr;
		for (const cls of classes) {
			try {
				const q = parseNasdaq(await getJson(`https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/info?assetclass=${cls}`, ctx.fetchImpl, ctx.timeoutMs), symbol);
				q.assetClass = cls;
				return q;
			} catch (e) {
				lastErr = e;
				if (!/not exist/i.test(e.message)) throw e;
			}
		}
		throw lastErr;
	},
	yahoo: async (symbol, ctx) => {
		let lastErr;
		for (const host of ["query1", "query2"]) { // two hosts: either may rate-limit independently
			try {
				return parseYahoo(await getJson(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1d`, ctx.fetchImpl, ctx.timeoutMs), symbol);
			} catch (e) { lastErr = e; }
		}
		throw lastErr;
	},
	finnhub: async (symbol, ctx) => {
		if (!ctx.finnhubKey) throw new Error("finnhub: no FINNHUB_API_KEY set");
		return parseFinnhub(await getJson(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}`, ctx.fetchImpl, ctx.timeoutMs, { "X-Finnhub-Token": ctx.finnhubKey }), symbol);
	}
};

/**
 * Try each configured source in order; first success wins. Sources that report no market status get the local
 * NYSE calendar's. Skips finnhub when no key is configured. Throws one aggregated error if everything fails.
 */
async function fetchQuote (config, { fetchImpl = globalThis.fetch, finnhubKey = "", now = new Date() } = {}) {
	const ctx = { fetchImpl, finnhubKey, timeoutMs: config.requestTimeout || 15000, assetClass: config.assetClass };
	const errors = [];
	for (const name of config.sources) {
		if (!SOURCES[name]) { errors.push(`${name}: unknown source`); continue; }
		if (name === "finnhub" && !finnhubKey) continue;
		try {
			const q = await SOURCES[name](config.symbol, ctx);
			if (!q.status) q.status = marketStatus(now);
			return q;
		} catch (e) {
			errors.push(`${name}: ${String(e.message).replace(/^\w+: /, "")}`);
		}
	}
	throw new Error(errors.join("; ") || "no sources configured");
}

module.exports = { mapStatus, parseNasdaq, parseYahoo, parseFinnhub, fetchQuote, SOURCES };
