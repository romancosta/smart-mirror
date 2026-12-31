/* Last-good cache with staleness + optional disk persistence. Fail soft: a failed refresh never clears data. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { fetchTeamEvents } = require("./espn");
const { summarizeTeam, isOffseason, isGameTime } = require("./summarize");
const { staleText, retryDelay } = require("../../MMM-Control/lib/freshness");

function teamKey (t) {
	return `${t.sport}/${t.league}/${t.id}`;
}

class TeamStore {
	/**
	 * @param {object} config module config (teams, intervals, timeZone, ...)
	 * @param {object} [deps] {fetchImpl, cacheFile, log}
	 */
	constructor (config, deps = {}) {
		this.config = config;
		this.fetchImpl = deps.fetchImpl || globalThis.fetch;
		this.cacheFile = deps.cacheFile || null;
		this.log = deps.log || console;
		this.state = {}; // key -> {events, lastSuccess, lastAttempt, lastError}
		this.fresh = new Set(); // keys refreshed successfully since this start
		this.failures = 0; // refresh rounds in a row with a failure → quick retries
		this.load();
	}

	load () {
		if (!this.cacheFile) return;
		try {
			this.state = JSON.parse(fs.readFileSync(this.cacheFile, "utf8"));
			// Anything loaded from disk is from a previous run: it must earn "fresh" with a new fetch.
			for (const s of Object.values(this.state)) s.lastError = s.lastError || "loaded from cache";
		} catch {
			this.state = {};
		}
	}

	save () {
		if (!this.cacheFile) return;
		try {
			fs.mkdirSync(path.dirname(this.cacheFile), { recursive: true });
			fs.writeFileSync(this.cacheFile, JSON.stringify(this.state));
		} catch (e) {
			this.log.warn(`[MMM-TeamSchedule] cache write failed: ${e.message}`);
		}
	}

	async refreshTeam (team, now = new Date()) {
		const key = teamKey(team);
		const s = this.state[key] || (this.state[key] = { events: [], lastSuccess: null, lastAttempt: null, lastError: null });
		s.lastAttempt = now.toISOString();
		try {
			const { events } = await fetchTeamEvents(team, {
				fetchImpl: this.fetchImpl, base: this.config.apiBase, now, timeoutMs: this.config.requestTimeout
			});
			s.events = events;
			s.lastSuccess = now.toISOString();
			s.lastError = null;
			this.fresh.add(key);
		} catch (e) {
			s.lastError = e.message;
			this.log.warn(`[MMM-TeamSchedule] ${team.name}: refresh failed, keeping last good data (${e.message})`);
		}
		return s;
	}

	async refreshAll (now = new Date()) {
		let failed = false;
		for (const team of this.config.teams) if ((await this.refreshTeam(team, now)).lastError) failed = true;
		this.failures = failed ? this.failures + 1 : 0;
		this.save();
	}

	isStale (s, now) {
		if (!s || !s.lastSuccess) return true;
		if (s.lastError) return true;
		return now - new Date(s.lastSuccess) > this.config.staleAfter;
	}

	/** Display rows for the front end, one per configured team, in config order. */
	rows (now = new Date()) {
		return this.config.teams.map((team) => {
			const s = this.state[teamKey(team)];
			if (!s || !s.lastSuccess) {
				return { name: team.name, last: null, live: null, next: null, message: s && s.lastError ? "Unavailable — retrying" : "Loading…", stale: Boolean(s && s.lastError), asOf: null };
			}
			const row = summarizeTeam(team, s.events, now, this.config);
			const stale = this.isStale(s, now);
			return { ...row, offseason: isOffseason(team, s.events, now, this.config.offseasonLeadDays), stale, staleText: staleText({ stale, sessionOk: this.fresh.has(teamKey(team)), lastSuccess: s.lastSuccess, now }), asOf: s.lastSuccess };
		});
	}

	/**
	 * Snapshots for sound cues (MMM-Sounds): teams refreshed successfully at `now`, with games that are live,
	 * starting within 2 h or finished within 8 h. Stale data never reaches the detector.
	 */
	soundFeed (now = new Date()) {
		const iso = now.toISOString();
		const t = now.getTime();
		return this.config.teams.flatMap((team) => {
			const s = this.state[teamKey(team)];
			if (!s || s.lastSuccess !== iso) return [];
			const games = (s.events || []).filter((e) => {
				const start = new Date(e.date).getTime();
				if (e.state === "in") return true;
				if (e.state === "pre") return start - t <= 2 * 3600e3 && t - start <= 6 * 3600e3;
				return e.state === "post" && t - start <= 8 * 3600e3;
			}).map((e) => ({ id: e.id, state: e.state, period: e.period, clock: e.clock, statusName: e.statusName, usScore: e.usScore, themScore: e.themScore }));
			return games.length ? [{ team: { id: String(team.id), name: team.name, sport: team.sport }, games }] : [];
		});
	}

	/** Poll faster while any team is playing or about to; after a failed round retry soon (30 s, 1 min, 2 min …). */
	nextDelay (now = new Date()) {
		const live = Object.values(this.state).some((s) => isGameTime(s.events || [], now, this.config.liveWindow));
		return retryDelay(this.failures, live ? this.config.liveUpdateInterval : this.config.updateInterval);
	}
}

module.exports = { TeamStore, teamKey };
