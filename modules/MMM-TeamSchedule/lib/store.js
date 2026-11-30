/* Last-good cache with staleness + optional disk persistence. Fail soft: a failed refresh never clears data. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { fetchTeamEvents } = require("./espn");
const { summarizeTeam, isGameTime } = require("./summarize");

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
		} catch (e) {
			s.lastError = e.message;
			this.log.warn(`[MMM-TeamSchedule] ${team.name}: refresh failed, keeping last good data (${e.message})`);
		}
		return s;
	}

	async refreshAll (now = new Date()) {
		for (const team of this.config.teams) await this.refreshTeam(team, now);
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
			return { ...row, stale: this.isStale(s, now), asOf: s.lastSuccess };
		});
	}

	/** Poll faster while any team is playing or about to. */
	nextDelay (now = new Date()) {
		const live = Object.values(this.state).some((s) => isGameTime(s.events || [], now, this.config.liveWindow));
		return live ? this.config.liveUpdateInterval : this.config.updateInterval;
	}
}

module.exports = { TeamStore, teamKey };
