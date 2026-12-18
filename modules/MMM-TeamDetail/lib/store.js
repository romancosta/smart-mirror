/* Per-team detail data: standings table(s), schedule, headlines, CFB polls. Fetched in the background (so a panel
 * opens instantly) and again when opened if older than refreshAfter. Last-good data per part is kept in memory and
 * on disk; a part that fails keeps its previous value and marks the panel "stale". */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const espn = require("../../MMM-TeamSchedule/lib/espn");
const standings = require("./standings");
const news = require("./news");
const { fixtureLists } = require("./fixtures");
const { staleText } = require("../../MMM-Control/lib/freshness");

const RETRY_AFTER = 2 * 60 * 1000; // a team whose last refresh failed is tried again this soon
const RANKINGS_URL = "https://site.api.espn.com/apis/site/v2/sports/football/college-football/rankings";

async function getJson (url, fetchImpl, timeoutMs) {
	const res = await fetchImpl(url, { headers: { Accept: "application/json", "User-Agent": "MagicMirror-TeamDetail/1.0" }, signal: AbortSignal.timeout(timeoutMs) });
	if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
	return res.json();
}

const tablesOf = (team) => (Array.isArray(team.standings) && team.standings.length ? team.standings : []);
const newsLeagueOf = (team) => team.newsLeague || (team.league === "all" ? (tablesOf(team)[0] || {}).league || "eng.1" : team.league);

class DetailStore {
	constructor (config, deps = {}) {
		this.config = config;
		this.fetchImpl = deps.fetchImpl || globalThis.fetch;
		this.cacheFile = deps.cacheFile || null;
		this.log = deps.log || console;
		this.state = {};
		this.inflight = {};
		this.fresh = new Set(); // teams refreshed without errors since this start (disk data is shown faded until then)
		if (this.cacheFile) {
			try { this.state = JSON.parse(fs.readFileSync(this.cacheFile, "utf8")) || {}; } catch { /* first run */ }
		}
	}

	team (id) { return this.config.teams.find((t) => String(t.id) === String(id)); }

	save () {
		if (!this.cacheFile) return;
		try {
			fs.mkdirSync(path.dirname(this.cacheFile), { recursive: true });
			fs.writeFileSync(this.cacheFile, JSON.stringify(this.state));
		} catch (e) { this.log.warn(`[MMM-TeamDetail] cache write failed: ${e.message}`); }
	}

	needsRefresh (id, now, maxAge) {
		const s = this.state[id];
		if (!s || !s.lastAttempt) return true;
		const since = now - new Date(s.lastAttempt);
		return since > maxAge || ((Boolean(s.lastError) || !this.fresh.has(String(id))) && since > RETRY_AFTER);
	}

	/** Refresh one team; concurrent calls share one request set. */
	refresh (id, now = new Date()) {
		if (!this.inflight[id]) this.inflight[id] = this._refresh(id, now).finally(() => { delete this.inflight[id]; });
		return this.inflight[id];
	}

	async _refresh (id, now) {
		const team = this.team(id);
		if (!team) return;
		const c = this.config;
		const s = this.state[id] || (this.state[id] = { tables: [], events: null, news: null, polls: null, keywords: null });
		const get = (u) => getJson(u, this.fetchImpl, c.requestTimeout);
		const errors = [];
		s.lastAttempt = now.toISOString();

		const tables = tablesOf(team);
		const [tableRes, eventsRes, pollsRes] = await Promise.all([
			Promise.allSettled(tables.map((t) => get(standings.standingsUrl(team.sport, t)))),
			espn.fetchTeamEvents(team, { fetchImpl: this.fetchImpl, now, timeoutMs: c.requestTimeout }).then((v) => ({ ok: v }), (e) => ({ err: e })),
			team.league === "college-football" && c.showPolls ? get(RANKINGS_URL).then((v) => ({ ok: v }), (e) => ({ err: e })) : Promise.resolve(null)
		]);

		tableRes.forEach((r, i) => {
			if (r.status === "rejected") return errors.push(`${tables[i].label}: ${r.reason.message}`);
			const built = standings.buildTable(r.value, team, tables[i], { rows: c.standingsRows });
			s.tables[i] = built || { label: tables[i].label, unavailable: true }; // off-season: team not in the table
			const names = this.namesFrom(r.value, team);
			if (names.length) s.keywords = names;
		});
		if (eventsRes.ok) s.events = eventsRes.ok.events; else errors.push(`schedule: ${eventsRes.err.message}`);
		if (pollsRes) { if (pollsRes.ok) s.polls = standings.pollRanks(pollsRes.ok, team.id); else errors.push(`polls: ${pollsRes.err.message}`); }

		try {
			const keywords = [team.name, ...(team.newsKeywords || []), ...(s.keywords || [])];
			s.news = news.pickHeadlines(await get(news.newsUrl(team.sport, newsLeagueOf(team), team.id)), team.id, { keywords, count: c.newsCount, maxTeams: c.newsMaxTeams });
		} catch (e) { errors.push(`news: ${e.message}`); }

		s.lastError = errors.length ? errors.join("; ") : null;
		if (!errors.length) {
			s.lastSuccess = now.toISOString();
			this.fresh.add(String(id));
		}
		if (errors.length) this.log.warn(`[MMM-TeamDetail] ${team.name}: kept last good data for ${errors.join("; ")}`);
		this.save();
	}

	/** The team's own names from a standings response, for matching headlines ("Hurricanes", "Man United"). */
	namesFrom (json, team) {
		const g = standings.findGroup(json, team.id);
		const e = g && g.standings.entries.find((x) => String(x.team.id) === String(team.id));
		return e ? [e.team.displayName, e.team.shortDisplayName, e.team.name].filter((x) => typeof x === "string" && x.length > 2) : [];
	}

	/** Display-ready panel for team `id` showing standings table number `choice`. */
	view (id, choice = 0, now = new Date()) {
		const team = this.team(id);
		if (!team) return null;
		const s = this.state[id];
		const c = this.config;
		const tables = tablesOf(team);
		const pick = Number.isInteger(choice) && choice >= 0 && choice < tables.length ? choice : 0;
		const v = { id: String(team.id), name: team.name, loaded: Boolean(s && (s.events || s.tables.length || s.news)), tableLabels: tables.map((t) => t.label), choice: pick };
		if (!s) return { ...v, stale: false, message: "Loading…" };
		const sessionOk = this.fresh.has(String(id));
		v.stale = Boolean(s.lastError) || !s.lastSuccess || !sessionOk || now - new Date(s.lastSuccess) > c.staleAfter;
		v.staleText = staleText({ stale: v.stale, sessionOk, lastSuccess: s.lastSuccess, now });
		const table = s.tables[pick] || null;
		v.table = table && !table.unavailable ? table : null;
		v.tableMessage = table && table.unavailable ? `Not in the ${table.label} table right now` : table ? null : `${(tables[pick] || {}).label || "Standings"} unavailable`;
		const polls = s.polls && Object.entries(s.polls).map(([k, r]) => `${k} #${r}`).join(" · ");
		v.summary = [v.table && v.table.summary, polls].filter(Boolean).join(" · ");
		const fx = s.events ? fixtureLists(s.events, team, now, { count: c.fixtureCount, timeZone: c.timeZone, competitionNames: c.competitionNames, labelShort: c.labelShort }) : { last: [], next: [], message: "Schedule unavailable" };
		Object.assign(v, fx);
		v.news = (s.news || []).map((n) => ({ headline: n.headline, age: news.age(n.published, now) }));
		return v;
	}
}

module.exports = { DetailStore, RANKINGS_URL, newsLeagueOf };
