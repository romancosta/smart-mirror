/* Tide store: predictions are deterministic, so cache them and only refetch when needed. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const noaa = require("./noaa");
const { staleText } = require("../../MMM-Control/lib/freshness");

class TideStore {
	constructor (config, deps = {}) {
		this.config = config;
		this.fetchImpl = deps.fetchImpl || globalThis.fetch;
		this.cacheFile = deps.cacheFile || null;
		this.log = deps.log || console;
		this.state = { events: [], lastSuccess: null, lastAttempt: null, lastError: null };
		if (this.cacheFile) {
			try {
				this.state = { ...this.state, ...JSON.parse(fs.readFileSync(this.cacheFile, "utf8")), lastError: null };
			} catch { /* no cache yet */ }
		}
	}

	save () {
		if (!this.cacheFile) return;
		try {
			fs.mkdirSync(path.dirname(this.cacheFile), { recursive: true });
			fs.writeFileSync(this.cacheFile, JSON.stringify(this.state));
		} catch (e) {
			this.log.warn(`[MMM-Tides] cache write failed: ${e.message}`);
		}
	}

	/** Fetch when: never succeeded, cache doesn't cover today, or the refresh interval elapsed. Failures retry slowly. */
	needsRefresh (now = new Date()) {
		const s = this.state;
		if (s.lastAttempt && now - new Date(s.lastAttempt) < this.config.retryInterval) return false;
		if (!s.lastSuccess) return true;
		const today = noaa.ymd(now, this.config.timeZone);
		if (!s.events.some((e) => e.date === today)) return true;
		return now - new Date(s.lastSuccess) >= this.config.updateInterval;
	}

	async refresh (now = new Date()) {
		const s = this.state;
		s.lastAttempt = now.toISOString();
		try {
			s.events = await noaa.fetchPredictions(this.config, { fetchImpl: this.fetchImpl, now });
			s.lastSuccess = now.toISOString();
			s.lastError = null;
		} catch (e) {
			s.lastError = e.message;
			this.log.warn(`[MMM-Tides] refresh failed, keeping last good data (${e.message})`);
		}
		this.save();
	}

	/**
	 * Stale = we can't vouch for what's on screen: the cache doesn't cover today, or refreshes have been failing
	 * for longer than staleAfter. (Predictions don't change, so merely being a few hours old is fine.)
	 */
	view (now = new Date()) {
		const s = this.state;
		const base = { station: this.config.station, stationName: this.config.stationName };
		if (!s.lastSuccess) return { ...base, loaded: false, stale: Boolean(s.lastError), message: s.lastError ? "Tide data unavailable — retrying" : "Loading…" };
		const sm = noaa.summarize(s.events, now, this.config);
		if (!sm.covered) return { ...base, loaded: false, stale: true, message: "Tide data unavailable — retrying" };
		const failingTooLong = Boolean(s.lastError) && now - new Date(s.lastSuccess) > this.config.staleAfter;
		// Tide predictions don't change, so data from before a restart is still right: no "Waiting to update" here.
		const text = staleText({ stale: failingTooLong, sessionOk: true, lastSuccess: s.lastSuccess, now });
		return { ...base, loaded: true, stale: failingTooLong, staleText: text, ...sm, showLows: this.config.showLows, asOf: s.lastSuccess };
	}
}

module.exports = { TideStore };
