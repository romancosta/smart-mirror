/* ESPN standings → a compact table around your team. Pure functions (tested on real captures).
 * Endpoint: https://site.api.espn.com/apis/v2/sports/<sport>/<league>/standings[?params]
 * The response is a tree of groups (league → conference → division); we use the deepest group that lists the team. */
"use strict";

const BASE = "https://site.api.espn.com/apis/v2/sports";

function standingsUrl (sport, table, base = BASE) {
	const q = table.params ? `?${String(table.params).replace(/^\?/, "")}` : "";
	return `${base.replace(/\/$/, "")}/${sport}/${table.league}/standings${q}`;
}

/** Deepest group whose entries include teamId, or null. */
function findGroup (node, teamId) {
	let found = null;
	const walk = (g, depth) => {
		const entries = (g.standings && g.standings.entries) || [];
		if (entries.some((e) => String(e.team && e.team.id) === String(teamId)) && (!found || depth >= found.depth)) found = { g, depth };
		for (const c of g.children || []) walk(c, depth + 1);
	};
	walk(node || {}, 0);
	return found && found.g;
}

/** Stats by ESPN `type` and `name` (main stats only: the CFB feed repeats every stat per home/away/conf split). */
function statMap (entry) {
	const m = {};
	for (const s of entry.stats || []) {
		const v = s.displayValue ?? (s.value === undefined ? undefined : String(s.value));
		if (v === undefined || v === null) continue;
		for (const k of [s.type, s.name]) if (k && !(k in m)) m[k] = v;
	}
	return m;
}

const num = (v) => { const n = Number(String(v ?? "").replace(/[^0-9.-]/g, "")); return Number.isFinite(n) ? n : null; };

// Columns per sport: [header, (stats) => text]. "#" is the position the table is sorted by.
const COLUMNS = {
	soccer: [["P", (s) => s.gamesPlayed], ["W-D-L", (s) => `${s.wins ?? 0}-${s.ties ?? 0}-${s.losses ?? 0}`], ["GD", (s) => s.pointDifferential], ["Pts", (s) => s.points]],
	basketball: [["W-L", (s) => s.overall || s.total], ["PCT", (s) => s.winPercent], ["GB", (s) => s.gamesBehind], ["L10", (s) => s["Last Ten Games"] || s.lasttengames], ["Strk", (s) => s.streak]],
	nfl: [["W-L", (s) => s.overall || s.total], ["PCT", (s) => s.winPercent], ["Div", (s) => s.divisionRecord || s["vs. Div."]], ["Strk", (s) => s.streak], ["Seed", (s) => s.playoffSeed]],
	"college-football": [["Conf", (s) => s["vs. Conf."] || s.vsconf], ["Overall", (s) => s.overall || s.total], ["Strk", (s) => s.streak]]
};
const columnsFor = (sport, league) => COLUMNS[league] || COLUMNS[sport] || COLUMNS.basketball;

/** Sorted rows: soccer by rank, NBA by playoff seed, NFL division by win % (ESPN order breaks ties), else ESPN's order. */
function sortEntries (entries, sport, league) {
	const rows = entries.map((e, i) => ({ e, s: statMap(e), i }));
	const key = sport === "soccer" ? (r) => num(r.s.rank)
		: sport === "basketball" ? (r) => num(r.s.playoffSeed)
			: league === "nfl" ? (r) => -num(r.s.winPercent)
				: null;
	if (key && rows.every((r) => key(r) !== null)) rows.sort((a, b) => key(a) - key(b) || a.i - b.i);
	return rows;
}

const ordinal = (n) => { const s = ["th", "st", "nd", "rd"]; const v = n % 100; return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`; };

/**
 * @param {object} json   ESPN standings response
 * @param {object} team   {id, sport}
 * @param {object} table  {label, league}
 * @param {object} [opts] {rows=7}
 * @returns {{label, group, season, columns, rows:[{pos, name, cells, us}], summary}|null}
 */
function buildTable (json, team, table, opts = {}) {
	const g = findGroup(json, team.id);
	if (!g) return null;
	const entries = g.standings.entries;
	const sorted = sortEntries(entries, team.sport, table.league);
	const cols = columnsFor(team.sport, table.league);
	const all = sorted.map((r, idx) => ({
		pos: idx + 1,
		name: r.e.team.shortDisplayName || r.e.team.displayName || r.e.team.abbreviation,
		cells: cols.map(([, f]) => String(f(r.s) ?? "")),
		us: String(r.e.team.id) === String(team.id),
		stats: r.s
	}));
	const me = all.findIndex((r) => r.us);
	const n = Math.max(3, opts.rows || 7);
	const start = Math.max(0, Math.min(me - Math.floor(n / 2), all.length - n));
	const rows = all.slice(start, start + n).map(({ stats, ...r }) => r);
	const us = all[me];
	const groupName = g.name || table.label;
	let summary = `${ordinal(us.pos)} in ${table.label}`;
	if (team.sport === "soccer" && us.stats.points) summary += ` · ${us.stats.points} pts`;
	else if (us.stats.overall) summary += ` · ${us.stats.overall}`;
	if (table.league === "nfl" && us.stats.playoffSeed && num(us.stats.playoffSeed) > 0) summary += ` · conference seed ${us.stats.playoffSeed}`;
	return {
		label: table.label,
		group: groupName,
		season: g.standings.seasonDisplayName || null,
		columns: cols.map(([h]) => h),
		rows,
		summary
	};
}

/** CFB polls: {AP: 6, CFP: 7} for the team (only polls that rank it). */
function pollRanks (json, teamId) {
	const NAMES = { ap: "AP", cfp: "CFP", usa: "Coaches" };
	const out = {};
	for (const r of (json && json.rankings) || []) {
		const label = NAMES[r.type];
		if (!label || label === "Coaches") continue;
		const hit = (r.ranks || []).find((x) => String(x.team && x.team.id) === String(teamId));
		if (hit && hit.current > 0) out[label] = hit.current;
	}
	return out;
}

module.exports = { BASE, standingsUrl, findGroup, statMap, sortEntries, buildTable, pollRanks, ordinal, COLUMNS };
