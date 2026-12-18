/* Fetches every feed, keeps each feed's last good items (memory + disk), and builds the ranked list on demand. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { parseFeed, parseEspnNews } = require("./rss");
const { prepare } = require("./feeds");
const { cluster, pick, wordsRe } = require("./rank");
const { staleText } = require("../../MMM-Control/lib/freshness");

const MAX_BYTES = 2 * 1024 * 1024;

class NewsStore {
	constructor (config, deps = {}) {
		this.config = config;
		this.fetchImpl = deps.fetchImpl || globalThis.fetch;
		this.cacheFile = deps.cacheFile || null;
		this.log = deps.log || console;
		this.state = { feeds: {}, lastAttempt: null };
		if (this.cacheFile) {
			try { this.state = { ...this.state, ...JSON.parse(fs.readFileSync(this.cacheFile, "utf8")) }; } catch { /* first run */ }
		}
		this.inflight = null;
		this.sessionOk = false; // headlines loaded from disk are from before this start: shown, but faded until refreshed
		this.topics = [];
		for (const t of config.hideTopics || []) {
			try { this.topics.push({ name: t.name, re: new RegExp(t.pattern, "iu"), unlessSources: t.unlessSources, newsOnly: t.newsOnly === true }); } catch (e) { this.log.warn(`[MMM-CenterNews] hideTopics "${t.name}" ignored: ${e.message}`); }
		}
		this.teamRe = wordsRe(config.followedTeams);
		this.sportsRe = wordsRe([...(config.followedTeams || []), ...(config.sportsInterests || [])]);
		this.hideRe = null;
	}

	/** Words the user hid from the phone page (already validated there). */
	setHidden (words) {
		this.hideRe = wordsRe(Array.isArray(words) ? words.filter((w) => typeof w === "string").slice(0, 50) : []);
	}

	save () {
		if (!this.cacheFile) return;
		try {
			fs.mkdirSync(path.dirname(this.cacheFile), { recursive: true });
			fs.writeFileSync(this.cacheFile, JSON.stringify(this.state));
		} catch (e) { this.log.warn(`[MMM-CenterNews] cache write failed: ${e.message}`); }
	}

	needsRefresh (now) {
		return !this.state.lastAttempt || now - new Date(this.state.lastAttempt) >= this.config.updateInterval;
	}

	refresh (now = new Date()) {
		if (!this.inflight) this.inflight = this._refresh(now).finally(() => { this.inflight = null; });
		return this.inflight;
	}

	async _refresh (now) {
		this.state.lastAttempt = now.toISOString();
		const results = await Promise.allSettled(this.config.feeds.map(async (f) => {
			const res = await this.fetchImpl(f.url, { headers: { "User-Agent": this.config.userAgent, Accept: "application/rss+xml, application/xml, text/xml, */*" }, signal: AbortSignal.timeout(this.config.requestTimeout) });
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const text = (await res.text()).slice(0, MAX_BYTES);
			const items = f.format === "espn" ? parseEspnNews(JSON.parse(text)) : parseFeed(text, { timeZone: this.config.timeZone });
			if (!items.length) throw new Error("no items");
			return items;
		}));
		const failed = [];
		results.forEach((r, i) => {
			const f = this.config.feeds[i];
			const st = this.state.feeds[f.url] || (this.state.feeds[f.url] = { items: [], lastSuccess: null, lastError: null });
			if (r.status === "fulfilled") {
				st.items = r.value.map((x) => ({ ...x, date: x.date ? x.date.toISOString() : null }));
				st.lastSuccess = now.toISOString();
				st.lastError = null;
			} else {
				st.lastError = r.reason.message;
				failed.push(`${f.name}: ${r.reason.message}`);
			}
		});
		for (const url of Object.keys(this.state.feeds)) if (!this.config.feeds.some((f) => f.url === url)) delete this.state.feeds[url]; // feed removed from config
		if (failed.length < results.length) {
			this.state.lastSuccess = now.toISOString(); // summary for diagnose.sh
			this.sessionOk = true;
		}
		this.state.lastError = failed.length ? failed.join("; ") : null;
		if (failed.length) this.log.warn(`[MMM-CenterNews] kept last good items for ${failed.join("; ")}`);
		this.save();
	}

	/** Ranked stories + staleness. Stale when most feeds are failing or nothing succeeded for staleAfter. */
	view (now = new Date()) {
		const c = this.config;
		const all = [];
		let ok = 0; let newest = 0;
		for (const f of c.feeds) {
			const st = this.state.feeds[f.url];
			if (!st) continue;
			if (!st.lastError && st.lastSuccess) ok++;
			if (st.lastSuccess) newest = Math.max(newest, Date.parse(st.lastSuccess));
			const items = st.items.map((x) => ({ ...x, date: x.date ? new Date(x.date) : null }));
			all.push(...prepare(items, f, { now, maxAgeHours: f.maxAgeHours || c.maxAgeHours }));
		}
		const stories = pick(cluster(all, { teamRe: this.teamRe }), { now, count: c.count, maxSports: c.maxSports, localSlots: c.localSlots, maxLocal: c.maxLocal, preference: c.feeds.filter((f) => !f.rankOnly).map((f) => f.name), hideRe: this.hideRe, topics: this.topics, sportsRe: this.sportsRe, teamRe: this.teamRe, teamMinSources: c.teamMinSources, teamSlots: c.teamSlots });
		const loaded = Boolean(this.state.lastAttempt);
		const stale = loaded && (!this.sessionOk || !newest || now - newest > c.staleAfter || ok < c.feeds.length / 2);
		return {
			loaded,
			stale,
			staleText: staleText({ stale, sessionOk: this.sessionOk, lastSuccess: newest ? new Date(newest).toISOString() : null, now }),
			message: !stories.length ? (loaded ? "No headlines right now" : "Loading headlines…") : null,
			stories: stories.map((s) => ({ headline: s.headline, source: s.source, sources: s.sources, sports: s.sports, local: s.local, team: s.team }))
		};
	}
}

module.exports = { NewsStore, MAX_BYTES };
