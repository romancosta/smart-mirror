/* What happened since the last look? Pure functions: (memo from the previous snapshot, new snapshot) → events.
 * The first snapshot of a game / fantasy week is only a baseline, so a restart mid-game never plays anything. */
"use strict";

/** Every event the mirror can make a sound for (config.js maps each to a sound file, or null for silence). */
const EVENTS = [
	"fantasy-lead-us", "fantasy-lead-them", // fantasy: the lead changed hands
	"goal-us", "score-us", "score-them", // "scores" teams (soccer, football): every score
	"tipoff", "period-end", "crunch-time", "lead-us", "lead-them", // "key-moments" teams (Heat)
	"final-win", "final-loss"
];

/** When one poll brings several events for a game, only the first of these plays (no stacked sounds). */
const PRIORITY = ["final-win", "final-loss", "lead-us", "lead-them", "goal-us", "score-us", "score-them", "crunch-time", "period-end", "tipoff"];
const mostImportant = (events) => events.reduce((best, e) => (best === null || PRIORITY.indexOf(e) < PRIORITY.indexOf(best) ? e : best), null);

const END_STATUSES = /^STATUS_(END_PERIOD|HALFTIME)$/;
const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const leaderOf = (us, them) => (us === null || them === null || us === them ? null : us > them ? "us" : "them");

/**
 * @param {object|undefined} memo  what the previous call returned as memo (undefined = first sighting)
 * @param {object} g               {state: pre|in|post, period, clock (s left), statusName, usScore, themScore}
 * @param {object} o               {profile: "scores" | "key-moments", sport, crunchSeconds=120, crunchPeriod=4}
 * @returns {{events: string[], memo: object}}
 */
function gameEvents (memo, g, { profile = "scores", sport = "", crunchSeconds = 120, crunchPeriod = 4 } = {}) {
	const s = { state: g.state, period: num(g.period), clock: num(g.clock), statusName: String(g.statusName || ""), us: num(g.usScore), them: num(g.themScore) };
	const lead = leaderOf(s.us, s.them);
	const crunch = s.state === "in" && s.period !== null && s.period >= crunchPeriod && s.clock !== null && s.clock <= crunchSeconds && !END_STATUSES.test(s.statusName);
	const breakNow = s.state === "in" && END_STATUSES.test(s.statusName);
	if (!memo) {
		const ended = [];
		for (let p = 1; p < (s.period || 1); p++) ended.push(p);
		if (breakNow && s.period) ended.push(s.period);
		return { events: [], memo: { ...s, leader: lead, ended, crunchDone: crunch || (s.period || 0) > crunchPeriod, final: s.state === "post" } };
	}
	const events = [];
	const next = { ...memo, ...s, leader: lead || memo.leader, ended: [...memo.ended] };
	if (memo.final) return { events, memo: { ...next, final: true } };
	if (s.state === "post") { // final whistle: the result is the only sound
		next.final = true;
		if (s.us !== null && s.them !== null && s.us !== s.them) events.push(s.us > s.them ? "final-win" : "final-loss");
		return { events, memo: next };
	}
	if (s.state !== "in") return { events, memo: next };

	if (profile === "key-moments") {
		if (memo.state === "pre") events.push("tipoff");
		const endedNow = breakNow && s.period && !next.ended.includes(s.period) ? s.period
			: (memo.period && s.period > memo.period && !next.ended.includes(memo.period) ? memo.period : null); // missed the break between polls
		if (endedNow) { events.push("period-end"); next.ended.push(endedNow); }
		if (crunch && !memo.crunchDone && s.period === crunchPeriod) { events.push("crunch-time"); next.crunchDone = true; }
		if (crunch && lead && memo.leader && lead !== memo.leader) events.push(lead === "us" ? "lead-us" : "lead-them");
	} else {
		if (s.us !== null && memo.us !== null && s.us > memo.us) events.push(sport === "soccer" ? "goal-us" : "score-us");
		if (s.them !== null && memo.them !== null && s.them > memo.them) events.push("score-them");
	}
	return { events, memo: next };
}

/**
 * Fantasy lead changes between two successful runs of the matchup model, within the same week.
 * @param {object|undefined} memo
 * @param {object} d  {week, me: number, opp: number}  (actual points so far)
 */
function fantasyEvents (memo, d) {
	const lead = leaderOf(num(d.me), num(d.opp));
	if (!memo || memo.week !== d.week) return { events: [], memo: { week: d.week, leader: lead } };
	const events = lead && memo.leader && lead !== memo.leader ? [lead === "us" ? "fantasy-lead-us" : "fantasy-lead-them"] : [];
	return { events, memo: { week: d.week, leader: lead || memo.leader } };
}

module.exports = { EVENTS, PRIORITY, gameEvents, fantasyEvents, leaderOf, mostImportant };
