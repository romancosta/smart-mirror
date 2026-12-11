/* ESPN public site API: request building, fetching and normalisation. No MagicMirror deps (unit-testable). */
"use strict";

const DEFAULT_BASE = "https://site.api.espn.com/apis/site/v2/sports";

// ESPN seasontype ids: 1 preseason, 2 regular, 3 postseason, 5 NBA play-in.
// The un-parameterised schedule call returns regular season only, so postseason must be requested explicitly.
const LEAGUE_SEASON_TYPES = {
	nba: [1, 2, 3, 5],
	wnba: [1, 2, 3],
	nfl: [1, 2, 3],
	"college-football": [2, 3],
	"mens-college-basketball": [2, 3],
	mlb: [1, 2, 3],
	nhl: [1, 2, 3]
};

/**
 * Build the list of schedule URLs for a team.
 * Soccer: past results (no param) + upcoming fixtures (?fixture=true); league "all" = every competition.
 * Others: one call per season type; optional explicit season year.
 * @param {object} team  {sport, league, id, seasonTypes?}
 * @param {object} [opts] {base, season}
 * @returns {string[]}
 */
function buildUrls (team, opts = {}) {
	const base = (opts.base || DEFAULT_BASE).replace(/\/$/, "");
	const root = `${base}/${team.sport}/${team.league}/teams/${team.id}/schedule`;
	if (team.sport === "soccer") {
		const season = opts.season ? `season=${opts.season}` : "";
		return [root + (season ? `?${season}` : ""), `${root}?fixture=true${season ? `&${season}` : ""}`];
	}
	const types = team.seasonTypes || LEAGUE_SEASON_TYPES[team.league] || [2, 3];
	return types.map((t) => `${root}?seasontype=${t}${opts.season ? `&season=${opts.season}` : ""}`);
}

function scoreOf (c) {
	if (c.score === undefined || c.score === null) return null;
	if (typeof c.score === "object") {
		const v = c.score.displayValue ?? c.score.value;
		return v === undefined || v === null || v === "" ? null : String(v);
	}
	return String(c.score);
}

/** ESPN status → seconds left in the period: numeric `clock`, else "1:59" / "45.2" from displayClock; null if unknown. */
function clockSeconds (status) {
	if (!status) return null;
	if (Number.isFinite(status.clock)) return status.clock;
	const m = /^(?:(\d+):)?(\d+(?:\.\d+)?)$/.exec(String(status.displayClock || "").trim());
	return m ? Number(m[1] || 0) * 60 + Number(m[2]) : null;
}

/**
 * Flatten one ESPN event into what the display needs, from the perspective of teamId.
 * @returns {object|null}
 */
function normalizeEvent (raw, teamId) {
	const comp = raw && raw.competitions && raw.competitions[0];
	if (!comp || !Array.isArray(comp.competitors)) return null;
	const us = comp.competitors.find((c) => String(c.team && c.team.id) === String(teamId));
	const them = comp.competitors.find((c) => c !== us);
	if (!us || !them) return null;
	const st = (comp.status && comp.status.type) || {};
	const rank = them.curatedRank && them.curatedRank.current;
	return {
		id: String(raw.id),
		date: raw.date || comp.date,
		timeValid: comp.timeValid !== false && raw.timeValid !== false,
		state: st.state || "pre", // pre | in | post
		completed: Boolean(st.completed),
		statusName: st.name || "",
		statusDetail: st.shortDetail || st.detail || "",
		period: Number.isFinite(Number(comp.status && comp.status.period)) ? Number(comp.status.period) : null, // live sounds (MMM-Sounds)
		clock: clockSeconds(comp.status), // seconds left in the period, or null
		homeAway: us.homeAway,
		neutral: Boolean(comp.neutralSite),
		usScore: scoreOf(us),
		themScore: scoreOf(them),
		usWinner: us.winner === true,
		themWinner: them.winner === true,
		opponent: {
			id: String(them.team.id),
			abbreviation: them.team.abbreviation,
			displayName: them.team.displayName,
			shortDisplayName: them.team.shortDisplayName,
			location: them.team.location,
			rank: rank && rank > 0 && rank < 99 ? rank : null
		},
		league: raw.league ? (raw.league.abbreviation || raw.league.shortName || raw.league.name || null) : null,
		leagueSlug: raw.league && raw.league.slug ? raw.league.slug : null, // e.g. "eng.1" (soccer "all" needs it for live lookups)
		seasonYear: raw.season && raw.season.year,
		seasonTypeId: raw.seasonType ? Number(raw.seasonType.type ?? raw.seasonType.id) : null,
		seasonTypeName: raw.seasonType ? raw.seasonType.name : null,
		week: raw.week ? raw.week.text || null : null,
		note: (comp.notes && comp.notes[0] && comp.notes[0].headline) || null
	};
}

/** Normalise + de-duplicate (by id) + sort ascending by date. */
function mergeEvents (responses, teamId) {
	const byId = new Map();
	for (const r of responses) {
		for (const raw of (r && r.events) || []) {
			const ev = normalizeEvent(raw, teamId);
			if (ev) byId.set(ev.id, ev);
		}
	}
	return [...byId.values()].sort((a, b) => new Date(a.date) - new Date(b.date));
}

/**
 * Season year the responses describe: requestedSeason (what was actually returned), falling back to season.
 * ESPN NBA uses the ending year, e.g. 2027 = 2026-27. `season` is "today's" season, so it is only a fallback.
 */
function seasonYearOf (responses) {
	let y = null;
	for (const key of ["requestedSeason", "season"]) {
		for (const r of responses) {
			const s = r && r[key];
			if (s && s.year && (!y || s.year > y)) y = s.year;
		}
		if (y) return y;
	}
	return y;
}

/**
 * Games whose schedule entry may lack a current score: live, past kickoff but not yet flipped to live,
 * or finished without a score yet. The team schedule endpoint leaves live scores empty (shown as 0-0).
 */
function needsLiveDetail (ev, now = new Date()) {
	const start = new Date(ev.date).getTime();
	const t = now.getTime();
	if (ev.state === "in") return true;
	if (ev.state === "pre") return ev.timeValid && start <= t && t - start <= 6 * 3600e3;
	return ev.state === "post" && t - start <= 8 * 3600e3 && (ev.usScore === null || ev.themScore === null);
}

/** Overlay score + status from an ESPN game summary (header.competitions[0]) onto a normalised event. */
function applySummary (ev, summary, teamId) {
	const comp = summary && summary.header && summary.header.competitions && summary.header.competitions[0];
	if (!comp || !Array.isArray(comp.competitors)) return ev;
	const us = comp.competitors.find((c) => String(c.team && c.team.id) === String(teamId) || String(c.id) === String(teamId));
	const them = comp.competitors.find((c) => c !== us);
	if (!us || !them) return ev;
	const status = comp.status || {};
	const st = status.type || {};
	const out = { ...ev };
	if (st.state) {
		out.state = st.state;
		out.completed = Boolean(st.completed);
		out.statusName = st.name || out.statusName;
		out.statusDetail = st.shortDetail || st.detail || out.statusDetail;
	}
	if (Number.isFinite(Number(status.period))) out.period = Number(status.period);
	const clock = clockSeconds(status);
	if (clock !== null) out.clock = clock;
	const usScore = scoreOf(us);
	const themScore = scoreOf(them);
	if (usScore !== null) out.usScore = usScore;
	if (themScore !== null) out.themScore = themScore;
	if (typeof us.winner === "boolean") out.usWinner = us.winner;
	if (typeof them.winner === "boolean") out.themWinner = them.winner;
	return out;
}

/**
 * Refresh live games from the per-game summary endpoint (the schedule endpoint has no live score).
 * Fail soft per game: on error the schedule's version is kept.
 */
async function overlayLive (team, events, { fetchImpl, base, now, timeoutMs }) {
	const root = (base || DEFAULT_BASE).replace(/\/$/, "");
	return Promise.all(events.map(async (ev) => {
		if (!needsLiveDetail(ev, now)) return ev;
		const league = team.league === "all" ? ev.leagueSlug : team.league;
		if (!league) return ev;
		try {
			const summary = await getJson(`${root}/${team.sport}/${league}/summary?event=${ev.id}`, fetchImpl, timeoutMs);
			return applySummary(ev, summary, team.id);
		} catch {
			return ev;
		}
	}));
}

async function getJson (url, fetchImpl, timeoutMs) {
	const res = await fetchImpl(url, {
		headers: { Accept: "application/json", "User-Agent": "MagicMirror-TeamSchedule/1.0" },
		signal: AbortSignal.timeout(timeoutMs)
	});
	if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
	return res.json();
}

/**
 * Fetch every schedule a team needs. Throws if any request fails (caller keeps last-good data).
 * If nothing upcoming exists (off-season), also probes next season once, which is a cheap 200/empty until
 * ESPN publishes it.
 * @returns {Promise<{events: object[], seasonYear: number|null, probedNextSeason: boolean}>}
 */
async function fetchTeamEvents (team, { fetchImpl = globalThis.fetch, base, now = new Date(), timeoutMs = 15000 } = {}) {
	const responses = await Promise.all(buildUrls(team, { base }).map((u) => getJson(u, fetchImpl, timeoutMs)));
	let events = mergeEvents(responses, team.id);
	const seasonYear = seasonYearOf(responses);
	let probedNextSeason = false;
	const hasUpcoming = events.some((e) => e.state !== "post" && new Date(e.date) >= now - 6 * 3600e3);
	if (!hasUpcoming && seasonYear && team.probeNextSeason !== false) {
		probedNextSeason = true;
		const next = await Promise.all(buildUrls(team, { base, season: seasonYear + 1 }).map((u) => getJson(u, fetchImpl, timeoutMs)));
		events = mergeEvents([...responses, ...next], team.id);
	}
	events = await overlayLive(team, events, { fetchImpl, base, now, timeoutMs });
	return { events, seasonYear, probedNextSeason };
}

module.exports = { DEFAULT_BASE, LEAGUE_SEASON_TYPES, buildUrls, normalizeEvent, mergeEvents, seasonYearOf, fetchTeamEvents, clockSeconds, needsLiveDetail, applySummary };
