/* Fantasy store: last-good matchup, window-aware polling, staleness, display model. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { runMatchup } = require("./runner");
const { isActive, seasonFor } = require("./schedule");
const { fetchScoreboard } = require("./scoreboard");
const { staleText } = require("../../MMM-Control/lib/freshness");

const nf = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
/** 0.856 -> "86%"; never claims certainty: >=99.5% -> ">99%", <=0.5% -> "<1%". */
const pct = (p) => (p >= 0.995 ? ">99%" : p <= 0.005 ? "<1%" : `${Math.round(p * 100)}%`);
/** {wins: 6, losses: 0, ties: 0} → "6-0" (ties only when there are any). */
const record = (r) => (r && Number.isInteger(r.wins) && Number.isInteger(r.losses) ? `${r.wins}-${r.losses}${r.ties ? `-${r.ties}` : ""}` : null);
/** "Shai Gilgeous-Alexander" → "S. Gilgeous-Alexander". */
const shortName = (n) => { const p = String(n).trim().split(/\s+/); return p.length > 1 ? `${p[0][0]}. ${p.slice(1).join(" ")}` : p[0]; };
const INJURY = { OUT: "OUT", DAY_TO_DAY: "DTD", QUESTIONABLE: "Q", DOUBTFUL: "D", SUSPENSION: "SUSP" };
const score = (n) => (Number.isInteger(n) ? nf.format(n) : n.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }));

class FantasyStore {
	constructor (config, deps = {}) {
		this.config = config;
		this.env = deps.env || process.env;
		this.cacheFile = deps.cacheFile || null;
		this.log = deps.log || console;
		this.fetchImpl = deps.fetchImpl || globalThis.fetch;
		this.board = null; // NBA scoreboard for the matchup panel: {date, teams, at}; memory only, it's live data
		this.running = false;
		this.state = { data: null, lastSuccess: null, lastAttempt: null, lastError: null };
		if (this.cacheFile) {
			try { this.state = { ...this.state, ...JSON.parse(fs.readFileSync(this.cacheFile, "utf8")), lastError: null }; } catch { /* no cache yet */ }
			this.upgradeDue = Boolean(this.state.data && this.state.data.me && !this.state.data.me.record && !deps.noUpgrade);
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
		if (this.upgradeDue) { // cache from before records/today's games existed: fetch them once now
			this.upgradeDue = false;
			return true;
		}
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

	/** Live NBA game status for the panel (only fetched while it's open). A failure keeps the last board. */
	async refreshBoard (now = new Date()) {
		const d = this.state.data;
		if (!d || !d.today) return;
		try {
			this.board = { date: d.today, teams: await fetchScoreboard(d.today, { fetchImpl: this.fetchImpl, timeout: this.config.boardTimeout || 10000 }), at: now.toISOString() };
		} catch (e) {
			this.log.warn(`[MMM-Fantasy] scoreboard failed, keeping last (${e.message})`);
		}
	}

	/** Matchup panel: each side's players with an NBA game on the data's day, their game status and fantasy points. */
	panel (now = new Date()) {
		const d = this.state.data;
		if (!d || !Array.isArray(d.me.games) || !Array.isArray(d.opp.games)) return { message: "Today's games aren't available yet" };
		const tz = this.config.timeZone;
		const time = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
		const todayEt = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(now);
		const board = this.board && this.board.date === d.today ? this.board.teams : {};
		const side = (s) => ({
			name: s.name,
			record: record(s.record),
			today: s.todayPoints === null || s.todayPoints === undefined ? null : score(s.todayPoints),
			rows: s.games.map((g) => {
				const b = board[String(g.proTeamId)];
				const started = b ? b.state !== "pre" : new Date(g.start) <= now;
				return {
					name: shortName(g.name),
					matchup: `${g.home === false ? "@" : "vs"} ${g.opp}`,
					status: b && b.state !== "pre" ? b.detail : started ? "Started" : time.format(new Date(g.start)),
					live: Boolean(b && b.state === "in"),
					pts: g.pts === null || g.pts === undefined ? (started ? "–" : "") : score(g.pts),
					bench: g.bench === true,
					injury: INJURY[g.injury] || null
				};
			})
		});
		const day = d.today === todayEt ? "TODAY" : new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(new Date(`${d.today}T12:00:00Z`)).toUpperCase();
		return { day, me: side(d.me), opp: side(d.opp) };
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
		const stale = this.isStale(now);
		return {
			loaded: true,
			stale,
			// A saved score is deliberately not refetched at every start (the model run is slow), so it's judged by age alone.
			staleText: staleText({ stale, sessionOk: true, lastSuccess: this.state.lastSuccess, now }),
			week: d.week,
			live: this.active(now),
			me: { name: d.me.name, record: record(d.me.record), score: score(d.me.actual), proj: nf.format(d.me.projTotal) },
			opp: { name: d.opp.name, record: record(d.opp.record), score: score(d.opp.actual), proj: nf.format(d.opp.projTotal) },
			leading, // true: we lead now; false: they lead; null: tied
			projectedWin: margin > 0,
			winProb: d.winProb === null || d.winProb === undefined ? null : pct(d.winProb),
			// Win probability from the model's simulation; only if that's unavailable fall back to the projected margin.
			outlook: d.winProb !== null && d.winProb !== undefined
				? `${pct(d.winProb)} win probability`
				: (margin === 0 ? "Projected tie" : `Projected ${margin > 0 ? "win by" : "loss by"} ${nf.format(Math.abs(margin))}`),
			asOf: this.state.lastSuccess,
			panel: this.panel(now)
		};
	}
}

module.exports = { FantasyStore, score, pct, record, shortName };
