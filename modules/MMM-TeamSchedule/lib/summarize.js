/* Turn normalised events into display-ready rows: last result, live game, next game. Pure functions. */
"use strict";

const LEAGUE_LABEL = { nfl: "NFL", nba: "NBA", wnba: "WNBA", mlb: "MLB", nhl: "NHL", "college-football": "NCAAF", "mens-college-basketball": "NCAAM" };

// Applied in order to ESPN note headlines / competition names. Overridable via config.labelReplacements.
const DEFAULT_LABEL_REPLACEMENTS = [
	[" Presented by .*$", ""],
	["^College Football Playoff ", "CFP "],
	[" at the ", " · "],
	[" Playoffs$", ""],
	["^NBA Play-In - ", "Play-In · "]
];

const DEAD_STATUSES = /POSTPONED|CANCELED|CANCELLED|SUSPENDED|FORFEIT/;

function isFriendly (ev) {
	return /friendly/i.test(ev.league || "") || /friendly/i.test(ev.seasonTypeName || "");
}

/**
 * Choose the last completed, live and next scheduled games relative to `now`.
 * @param {object[]} events ascending by date (from espn.mergeEvents)
 * @param {Date} now
 * @param {object} [opts] {includeFriendlies=true}
 */
function pickGames (events, now, opts = {}) {
	const includeFriendlies = opts.includeFriendlies !== false;
	const t = now.getTime();
	const usable = events.filter((e) => (includeFriendlies || !isFriendly(e)) && !(DEAD_STATUSES.test(e.statusName) && !e.completed));
	const live = usable.find((e) => e.state === "in") || null;
	let last = null;
	for (const e of usable) if (e.state === "post" && e.completed && new Date(e.date).getTime() <= t) last = e;
	// A "pre" game whose start time just passed (delayed) still counts as next for a few hours.
	const next = usable.find((e) => e.state === "pre" && new Date(e.date).getTime() >= t - 4 * 3600e3 && e !== live) || null;
	return { last, live, next };
}

function applyReplacements (s, replacements) {
	let out = s;
	for (const [from, to] of replacements) out = out.replace(new RegExp(from), to);
	return out.trim();
}

/** Human competition label for an event ("Premier League", "CFP Quarterfinal · Goodyear Cotton Bowl Classic", "NFL · Week 13"). */
function competitionLabel (ev, team, opts = {}) {
	const replacements = opts.labelReplacements || DEFAULT_LABEL_REPLACEMENTS;
	const names = opts.competitionNames || {};
	const base = team.competition || LEAGUE_LABEL[team.league] || (team.league || "").toUpperCase();
	let label;
	if (ev.note) label = applyReplacements(ev.note, replacements);
	else if (team.sport === "soccer") label = applyReplacements(ev.league || base, replacements);
	else if (ev.seasonTypeId === 1) label = "Preseason";
	else if (ev.seasonTypeId === 3) label = `${base} Playoffs`;
	else if (ev.seasonTypeId === 5) label = `${base} Play-In`;
	else if (ev.week && team.sport === "football") label = `${base} · ${ev.week}`;
	else label = base;
	return names[label] || label;
}

function resultLetter (ev, team) {
	if (ev.usWinner) return "W";
	if (ev.themWinner) return "L";
	// Completed with no winner: draw (soccer) or tie (NFL). Fall back to score comparison if flags are missing.
	const a = Number(ev.usScore); const b = Number(ev.themScore);
	if (!Number.isNaN(a) && !Number.isNaN(b) && a !== b) return a > b ? "W" : "L";
	return team.sport === "soccer" ? "D" : "T";
}

function opponentText (ev, nameField = "shortDisplayName") {
	const o = ev.opponent;
	const name = o[nameField] || o.shortDisplayName || o.displayName || o.abbreviation;
	const prefix = ev.homeAway === "away" && !ev.neutral ? "@" : "vs";
	return `${prefix} ${o.rank ? `#${o.rank} ` : ""}${name}`;
}

function ymd (d, timeZone) {
	return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** "Today 7:30 PM", "Tomorrow 1:00 PM", "Wed 12/2 3:15 PM", "Sat 12/5 TBD" — all in `timeZone`. */
function formatWhen (iso, now, { timeZone = "America/New_York", timeValid = true, withTime = true } = {}) {
	const d = new Date(iso);
	const dayDiff = Math.round((Date.parse(ymd(d, timeZone)) - Date.parse(ymd(now, timeZone))) / 86400e3);
	let day;
	if (dayDiff === 0) day = "Today";
	else if (dayDiff === 1) day = "Tomorrow";
	else if (dayDiff === -1) day = "Yesterday";
	else {
		const wd = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short" }).format(d);
		const md = new Intl.DateTimeFormat("en-US", { timeZone, month: "numeric", day: "numeric" }).format(d);
		day = `${wd} ${md}`;
		if (Math.abs(dayDiff) > 300) day += `/${new Intl.DateTimeFormat("en-US", { timeZone, year: "2-digit" }).format(d)}`;
	}
	if (!withTime) return day;
	if (!timeValid) return `${day} TBD`;
	const time = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(d);
	return `${day} ${time}`;
}

/**
 * Build the display row for one team.
 * @returns {{name, last, live, next, message}}
 */
function summarizeTeam (team, events, now, opts = {}) {
	const tz = opts.timeZone || "America/New_York";
	const nameField = team.opponentName || opts.opponentName || "shortDisplayName";
	const { last, live, next } = pickGames(events, now, { includeFriendlies: team.includeFriendlies });
	const row = { name: team.name, last: null, live: null, next: null, message: null };
	if (last) {
		row.last = {
			result: resultLetter(last, team),
			score: last.usScore !== null && last.themScore !== null ? `${last.usScore}–${last.themScore}` : "",
			opponent: opponentText(last, nameField),
			when: formatWhen(last.date, now, { timeZone: tz, withTime: false }),
			competition: competitionLabel(last, team, opts)
		};
	}
	if (live) {
		row.live = {
			score: `${live.usScore ?? 0}–${live.themScore ?? 0}`,
			opponent: opponentText(live, nameField),
			detail: live.statusDetail,
			competition: competitionLabel(live, team, opts)
		};
	}
	if (next) {
		row.next = {
			opponent: opponentText(next, nameField),
			when: formatWhen(next.date, now, { timeZone: tz, timeValid: next.timeValid }),
			competition: competitionLabel(next, team, opts)
		};
	} else if (!live) {
		row.message = last ? "Season over · next game TBD" : "No games scheduled";
	}
	return row;
}

const DAY = 24 * 3600e3;
const SEASON_GAP_DAYS = 40; // a longer break between two games is an off-season (bowl waits and winter breaks are shorter)
const IDLE_DAYS = 10; // nothing scheduled for this long after a game = season over (bowls and playoffs are announced sooner)

/** True from the end of a team's season until `leadDays` before its next game. */
function isOffseason (team, events, now, leadDays = 7) {
	const { last, live, next } = pickGames(events, now, { includeFriendlies: team.includeFriendlies });
	if (live) return false;
	const t = now.getTime();
	const lastAt = last ? new Date(last.date).getTime() : -Infinity;
	if (next) {
		const nextAt = new Date(next.date).getTime();
		return nextAt - t > leadDays * DAY && nextAt - lastAt > SEASON_GAP_DAYS * DAY;
	}
	const eliminated = Boolean(last) && team.sport !== "soccer" && last.seasonTypeId === 3 && resultLetter(last, team) === "L";
	return eliminated || t - lastAt > IDLE_DAYS * DAY;
}

/** True when a game is live or starts within `windowMs` — used to poll faster. */
function isGameTime (events, now, windowMs = 30 * 60e3) {
	const t = now.getTime();
	return events.some((e) => e.state === "in" || (e.state === "pre" && Math.abs(new Date(e.date).getTime() - t) <= windowMs));
}

module.exports = { DEFAULT_LABEL_REPLACEMENTS, pickGames, competitionLabel, resultLetter, opponentText, formatWhen, summarizeTeam, isOffseason, isGameTime, isFriendly };
