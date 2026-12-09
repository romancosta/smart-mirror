/* Which tickers the mirror shows when the phone page hasn't picked any: config `symbols` (list) or the older `symbol`. */
"use strict";

const MAX_STOCKS = 5;
const SYMBOL_RE = /^[A-Z]{1,5}(\.[A-Z]{1,2})?$/;

function stockList (config = {}) {
	const raw = Array.isArray(config.symbols) && config.symbols.length ? config.symbols : [config.symbol];
	const seen = new Set();
	const out = [];
	for (const r of raw) {
		const symbol = String((r && r.symbol) || r || "").trim().toUpperCase();
		if (!SYMBOL_RE.test(symbol) || seen.has(symbol)) continue;
		seen.add(symbol);
		out.push({ symbol, assetClass: (r && r.assetClass) || (out.length === 0 ? config.assetClass : undefined) || null });
	}
	return out.slice(0, MAX_STOCKS);
}

module.exports = { stockList, MAX_STOCKS, SYMBOL_RE };
