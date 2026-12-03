/* Fantasy store: last-good matchup, window-aware polling, staleness, display model. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { runMatchup } = require("./runner");
const { isActive, seasonFor } = require("./schedule");

const nf = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
/** 0.856 -> "86%"; never claims certainty: >=99.5% -> ">99%", <=0.5% -> "<1%". */
const pct = (p) => (p >= 0.995 ? ">99%" : p <= 0.005 ? "<1%" : `${Math.round(p * 100)}%`);
const score = (n) => (Number.isInteger(n) ? nf.format(n) : n.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }));

class FantasyStore {
	constructor (config, deps = {}) {
		this.config = config;
		this.env = deps.env || process.env;
		this.cacheFile = deps.cacheFile || null;
		this.log = deps.log || console;
		this.running = false;
		this.state = { data: null, lastSuccess: null, lastAttempt: null, lastError: null };
		if (this.cacheFile) {
			try { this.state = { ...this.state, ...JSON.parse(fs.readFileSync(this.cacheFile, "utf8")), lastError: null }; } catch { /* no cache yet */ }
		}
	}

	save () {
		if (!this.cacheFile) return;
		try {
			fs.mkdirSync(path.dirname(this.cacheFile), { recursive: true });
			fs.writeFileSync(this.cacheFile, JSON.stringify(this.state));
		} catch (e) { this.log.warn(`[MMM-Fantasy] cache write failed: ${e.message}`); }
	}

	active (now) {
		return isActive(now, this.config.windows, this.config.timeZone, this.config.tailMinutes);
	}

	interval (now) {
		return this.active(now) ? this.config.updateInterval : this.config.idleInterval;
	}

	/** Poll every updateInterval inside a window (+tail), every idleInterval otherwise; retry failures after retryInterval. */
	needsRefresh (now = new Date()) {
		const s = this.state;
		if (this.running) return false;
		if (s.lastAttempt) {
			const sinceAttempt = now - new Date(s.lastAttempt);
			if (s.lastError ? sinceAttempt < this.config.retryInterval : (s.lastSuccess && now - new Date(s.lastSuccess) < this.interval(now))) return false;
		}
		return true;
	}

	async refresh (now = new Date()) {
		const s = this.state;
		this.running = true;
		s.lastAttempt = now.toISOString();
		try {
			s.data = await runMatchup(this.config, { env: this.env, now, seasonFor: (d) => seasonFor(d, this.config.timeZone) });
			s.lastSuccess = now.toISOString();
			s.lastError = null;
		} catch (e) {
			s.lastError = e.message;
			this.log.warn(`[MMM-Fantasy] refresh failed, keeping last good data (${e.message})`);
		} finally {
			this.running = false;
		}
		this.save();
	}

	/** Stale = no success for staleFactor x the current interval, or a failure outstanding while inside a window. */
	isStale (now) {
		const s = this.state;
		if (!s.lastSuccess) return true;
		const age = now - new Date(s.lastSuccess);
		return age > this.config.staleFactor * this.interval(now) || (Boolean(s.lastError) && this.active(now) && age > 2 * this.config.updateInterval);
	}

	view (now = new Date()) {
		const { data: d, lastError } = this.state;
		if (!d) return { loaded: false, stale: Boolean(lastError), message: lastError ? "Fantasy score unavailable — retrying" : "Loading…" };
		const margin = d.margin;
		const leading = d.me.actual === d.opp.actual ? null : d.me.actual > d.opp.actual;
		return {
			loaded: true,
			stale: this.isStale(now),
			week: d.week,
			live: this.active(now),
			me: { name: d.me.name, score: score(d.me.actual), proj: nf.format(d.me.projTotal) },
			opp: { name: d.opp.name, score: score(d.opp.actual), proj: nf.format(d.opp.projTotal) },
			leading, // true: we lead now; false: they lead; null: tied
			projectedWin: margin > 0,
			winProb: d.winProb === null || d.winProb === undefined ? null : pct(d.winProb),
			// Win probability from the model's simulation; only if that's unavailable fall back to the projected margin.
			outlook: d.winProb !== null && d.winProb !== undefined
				? `${pct(d.winProb)} win probability`
				: (margin === 0 ? "Projected tie" : `Projected ${margin > 0 ? "win by" : "loss by"} ${nf.format(Math.abs(margin))}`),
			asOf: this.state.lastSuccess
		};
	}
}

module.exports = { FantasyStore, score, pct };
