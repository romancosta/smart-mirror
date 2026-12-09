/* Stock store: last-good quote, staleness scaled to the current polling interval, status-aware refresh rate. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { fetchQuote, fetchIntraday } = require("./sources");
const { marketStatus, LABELS } = require("./market");

const money = (n) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (n, digits = 2) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(digits)}`;

class StockStore {
	constructor (config, deps = {}) {
		this.config = config;
		this.fetchImpl = deps.fetchImpl || globalThis.fetch;
		this.finnhubKey = deps.finnhubKey || "";
		this.cacheFile = deps.cacheFile || null;
		this.log = deps.log || console;
		this.state = { quote: null, lastSuccess: null, lastAttempt: null, lastError: null, spark: null };
		if (this.cacheFile) {
			try { this.state = { ...this.state, ...JSON.parse(fs.readFileSync(this.cacheFile, "utf8")), lastError: null }; } catch { /* no cache yet */ }
		}
		this.dropIfOtherSymbol();
	}

	/** A cached quote for a different ticker (the symbol was changed) must never be shown under the new one. */
	dropIfOtherSymbol () {
		const q = this.state.quote;
		if (q && q.symbol !== this.config.symbol) this.state = { quote: null, lastSuccess: null, lastAttempt: null, lastError: null, spark: null };
		const sp = this.state.spark;
		if (sp && sp.symbol !== this.config.symbol) this.state.spark = null;
	}

	/** Switch ticker live (from the phone page). Returns true if it changed. */
	setSymbol ({ symbol, name, assetClass }) {
		if (!/^[A-Z]{1,5}(\.[A-Z]{1,2})?$/.test(String(symbol)) || symbol === this.config.symbol) return false;
		this.config = { ...this.config, symbol, name: name || symbol, assetClass: assetClass || undefined };
		this.dropIfOtherSymbol();
		this.save();
		return true;
	}

	save () {
		if (!this.cacheFile) return;
		try {
			fs.mkdirSync(path.dirname(this.cacheFile), { recursive: true });
			fs.writeFileSync(this.cacheFile, JSON.stringify(this.state));
		} catch (e) { this.log.warn(`[MMM-Stock] cache write failed: ${e.message}`); }
	}

	/** Seconds-level cadence while trading, relaxed in extended hours, slow when closed. */
	interval (now) {
		return this.config.intervals[marketStatus(now)];
	}

	nextDelay (now = new Date()) {
		return this.interval(now);
	}

	async refresh (now = new Date()) {
		const s = this.state;
		s.lastAttempt = now.toISOString();
		try {
			const symbol = this.config.symbol;
			const q = await fetchQuote(this.config, { fetchImpl: this.fetchImpl, finnhubKey: this.finnhubKey, now });
			if (symbol !== this.config.symbol) return; // ticker changed while this request was in flight
			s.quote = q;
			s.lastSuccess = now.toISOString();
			s.lastError = null;
		} catch (e) {
			s.lastError = e.message;
			this.log.warn(`[MMM-Stock] refresh failed, keeping last good quote (${e.message})`);
		}
		this.save();
	}

	/** Today's line for the mini chart, at most every sparkEvery ms (default 5 min); not refetched while the market
	 * is closed once a line exists. A failure keeps the old line. Called after the quote is shown, so it never delays it. */
	async refreshSpark (now = new Date()) {
		if (this.config.spark === false) return;
		const s = this.state;
		if (s.spark && s.spark.symbol === this.config.symbol && marketStatus(now) === "closed" && s.sparkTry && now - new Date(s.sparkTry.at) < 6 * 60 * 60 * 1000) return;
		const every = this.config.sparkEvery || 5 * 60 * 1000;
		if (s.sparkTry && s.sparkTry.symbol === this.config.symbol && now - new Date(s.sparkTry.at) < every) return;
		const symbol = this.config.symbol;
		s.sparkTry = { symbol, at: now.toISOString() };
		try {
			const sp = await fetchIntraday(this.config, { fetchImpl: this.fetchImpl });
			if (symbol !== this.config.symbol) return;
			s.spark = { symbol, points: sp.points.map((n) => Math.round(n * 100) / 100), prevClose: sp.prevClose };
		} catch (e) {
			this.log.warn(`[MMM-Stock] ${symbol} mini chart unavailable, keeping the last one (${e.message})`);
		}
		this.save();
	}

	/** Stale when nothing succeeded for staleFactor × the current interval (min staleMin). */
	isStale (now) {
		const s = this.state;
		if (!s.lastSuccess) return true;
		const limit = Math.max(this.config.staleMin, this.config.staleFactor * this.interval(now));
		return now - new Date(s.lastSuccess) > limit;
	}

	view (now = new Date()) {
		const { quote: q, lastSuccess, lastError } = this.state;
		const base = { symbol: this.config.symbol, name: this.config.name };
		if (!q) return { ...base, loaded: false, stale: Boolean(lastError), message: lastError ? "Quote unavailable — retrying" : "Loading…" };
		const stale = this.isStale(now);
		// A stale quote's own status may be hours old (e.g. "open" from yesterday) → use the local calendar instead.
		const status = stale ? marketStatus(now) : (q.status || marketStatus(now));
		const dir = q.change > 0 ? "up" : q.change < 0 ? "down" : "flat";
		return {
			...base, loaded: true, stale,
			price: money(q.price),
			change: signed(q.change),
			changePct: `${signed(q.changePct)}%`,
			arrow: { up: "▲", down: "▼", flat: "–" }[dir],
			direction: dir,
			status, statusLabel: LABELS[status],
			source: q.source, asOf: lastSuccess, asOfText: q.asOfText,
			spark: this.state.spark && this.state.spark.symbol === this.config.symbol ? { points: this.state.spark.points, prevClose: this.state.spark.prevClose } : null
		};
	}
}

module.exports = { StockStore, money, signed };
