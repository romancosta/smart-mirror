/* Last ~5 results and next ~5 games, reusing the sports row module's ESPN parsing and labels. */
"use strict";

const sum = require("../../MMM-TeamSchedule/lib/summarize");

const DEAD = /POSTPONED|CANCELED|CANCELLED|SUSPENDED|FORFEIT/;

/**
 * @param {object[]} events  normalised events (MMM-TeamSchedule espn.mergeEvents), ascending
 * @param {object} team      team config
 * @param {Date} now
 * @param {object} opts      {count=5, timeZone, competitionNames, opponentName}
 * @returns {{last: object[], next: object[], message: string|null}}
 */
function fixtureLists (events, team, now, opts = {}) {
	const count = opts.count || 5;
	const tz = opts.timeZone || "America/New_York";
	const labelOpts = { competitionNames: opts.competitionNames || {} };
	const shorten = (label) => (opts.labelShort || []).reduce((l, [from, to]) => l.replace(new RegExp(from), to), label || "");
	const nameField = team.opponentName || opts.opponentName || "shortDisplayName";
	const usable = events.filter((e) => (team.includeFriendlies !== false || !sum.isFriendly(e)) && !(DEAD.test(e.statusName) && !e.completed));
	const t = now.getTime();
	const done = usable.filter((e) => e.state === "post" && e.completed && new Date(e.date).getTime() <= t);
	const live = usable.filter((e) => e.state === "in");
	const upcoming = usable.filter((e) => e.state === "pre" && new Date(e.date).getTime() >= t - 4 * 3600e3);

	const last = done.slice(-count).reverse().map((e) => ({
		result: sum.resultLetter(e, team),
		score: e.usScore !== null && e.themScore !== null ? `${e.usScore}–${e.themScore}` : "",
		opponent: sum.opponentText(e, nameField),
		when: sum.formatWhen(e.date, now, { timeZone: tz, withTime: false }),
		competition: shorten(sum.competitionLabel(e, team, labelOpts))
	}));
	const next = [
		...live.map((e) => ({ live: true, when: `LIVE ${e.usScore ?? 0}–${e.themScore ?? 0}`, opponent: sum.opponentText(e, nameField), competition: e.statusDetail })),
		...upcoming.slice(0, count).map((e) => ({
			when: sum.formatWhen(e.date, now, { timeZone: tz, timeValid: e.timeValid }),
			opponent: sum.opponentText(e, nameField),
			competition: shorten(sum.competitionLabel(e, team, labelOpts))
		}))
	].slice(0, count);
	let message = null;
	if (!next.length) message = last.length ? "Season over · next game TBD" : "No games scheduled";
	return { last, next, message };
}

module.exports = { fixtureLists };
