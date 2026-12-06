/* Group headlines from many outlets into stories, then rank: the more outlets cover a story, the bigger it is.
 * No AI: word overlap on headlines, weighted so rare words (names, places) count more than common ones. */
"use strict";

const STOP = new Set(("a an and are as at be been but by for from has have he her his how in into is it its new not of on or our out over "
	+ "says say said she that the their them they this to up was we were what when where which who will with would you your "
	+ "after amid about against all also back before could first get gets got just more most no now off one only other "
	+ "than then there these those two under us very why year years day days week weeks says told may might can cant dont "
	+ "wont isnt here make makes made take takes like news report reports latest live update updates video watch "
	// Local context words appear in most South Florida headlines, so they can't tie two stories together.
	+ "florida south miami dade broward county").split(" "));

/** Crude stemmer: retire / retires / retiring / retirement → "retir". */
function stem (w) {
	for (const suf of ["ments", "ment", "ings", "ing", "ies", "ied", "ers", "ed", "es", "s"]) {
		if (w.length - suf.length >= 4 && w.endsWith(suf)) { w = w.slice(0, -suf.length); break; }
	}
	return w.length >= 5 && w.endsWith("e") ? w.slice(0, -1) : w;
}

function tokens (title) {
	const norm = title.toLowerCase().replace(/[’'`]s\b/g, "").replace(/[’'`]/g, "").replace(/(\w)-(\w)/g, "$1$2").replace(/u\.s\./g, "usa").replace(/\bman(?:chester)?\s+(?:utd|united)\b/g, "manunited");
	const out = new Set();
	for (const w of norm.split(/[^a-z0-9]+/)) {
		if (!w || STOP.has(w)) continue;
		if (/^\d+$/.test(w) ? w.length < 2 : w.length < 3) continue;
		out.add(stem(w));
	}
	return out;
}

/**
 * @param {object[]} items  [{title, link, date, source, sports, local, rankOnly}]
 * @param {object} [opts]   {threshold=0.5, minShared=2, minRare=2, commonFraction=0.06, teamRe, teamThreshold=0.3}
 *   Two sports headlines that both name a followed team (teamRe) join at the looser teamThreshold: a team's big day
 *   ("fans block the bus", "kick-off delayed by protest", "win after fan protests") is told in very different words.
 * @returns {object[]} clusters [{items, sources: Set}]
 */
function cluster (items, opts = {}) {
	const { threshold = 0.5, minShared = 2, minRare = 2, commonFraction = 0.06, teamRe = null, teamThreshold = 0.3 } = opts;
	const toks = items.map((i) => tokens(i.title));
	const teamHit = items.map((i) => Boolean(teamRe && i.sports && teamRe.test(i.title)));
	const df = new Map();
	for (const t of toks) for (const w of t) df.set(w, (df.get(w) || 0) + 1);
	const n = items.length || 1;
	const idf = (w) => Math.log(1 + n / df.get(w));
	const common = (w) => df.get(w) / n > commonFraction; // e.g. "trump" on a busy day: never enough on its own
	const parent = items.map((_, i) => i);
	const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
	const weight = (set) => [...set].reduce((s, w) => s + idf(w), 0);
	const W = toks.map(weight);
	for (let i = 0; i < items.length; i++) {
		for (let j = i + 1; j < items.length; j++) {
			if (items[i].source === items[j].source && items[i].title === items[j].title) { parent[find(j)] = find(i); continue; } // same story in two sections
			const shared = [...toks[i]].filter((w) => toks[j].has(w));
			const rare = shared.filter((w) => !common(w));
			if (shared.length < minShared || rare.length < minRare) continue;
			const sim = weight(shared) / Math.min(W[i], W[j]);
			if (sim >= (teamHit[i] && teamHit[j] ? teamThreshold : threshold)) parent[find(j)] = find(i);
		}
	}
	const groups = new Map();
	items.forEach((it, i) => {
		const r = find(i);
		if (!groups.has(r)) groups.set(r, []);
		groups.get(r).push(it);
	});
	return [...groups.values()].map((g) => ({ items: g, sources: new Set(g.map((x) => x.source)), tokens: g.map((x) => toks[items.indexOf(x)]) }));
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whole-word, case-insensitive match for any of the words/phrases ("Schumer" matches "Schumer’s", not "Schumerville"). */
function wordsRe (words) {
	const list = (words || []).filter((w) => typeof w === "string" && w.trim()).map((w) => escapeRe(w.trim()).replace(/\s+/g, "\\s+"));
	return list.length ? new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:${list.join("|")})(?=$|[^\\p{L}\\p{N}])`, "iu") : null;
}

/**
 * Should this story be left out?
 * - hide:   any headline in the story mentions a word the user hid (phone page)
 * - topics: most of its headlines match a topic pattern, and fewer than `unlessSources` outlets cover it
 *           (`newsOnly` topics don't apply to sports stories)
 * - sports: a sports story that mentions none of the user's sports interests
 */
function filtered (c, sports, { hideRe, topics = [], sportsRe }) {
	const titles = c.items.map((i) => i.title);
	if (hideRe && titles.some((t) => hideRe.test(t))) return true;
	for (const tp of topics) {
		if (tp.newsOnly && sports) continue;
		const share = titles.filter((t) => tp.re.test(t)).length / titles.length;
		if (share >= 0.5 && c.sources.size < (tp.unlessSources || Infinity)) return true;
	}
	return Boolean(sports && sportsRe && !titles.some((t) => sportsRe.test(t)));
}

/**
 * Rank and pick what the mirror shows.
 * Order: news (world, national, local) first, by coverage then freshness; then sports. One local slot is kept for
 * the top South Florida story if none made the list on its own.
 * @param {object[]} clusters  from cluster()
 * @param {object} o           {now, count=6, maxSports=2, localSlots=1, maxLocal=2, preference: source names, best first,
 *                             hideRe, topics: [{re, unlessSources}], sportsRe}  (see filtered()),
 *                             teamRe, teamMinSources=2, teamSlots=1: up to teamSlots sports stories about your teams,
 *                             covered by teamMinSources+ outlets, lead the sports section (a big Man Utd story beats a bowl schedule)
 */
function pick (clusters, o) {
	const { now = new Date(), count = 6, maxSports = 2, localSlots = 1, maxLocal = 2, preference = [] } = o;
	const pref = (s) => { const i = preference.indexOf(s); return i < 0 ? 99 : i; };
	const stories = clusters.map((c) => {
		const shown = c.items.filter((i) => !i.rankOnly);
		if (!shown.length) return null; // ranking-only source (AllSides) never supplies the headline
		const newest = Math.max(...c.items.map((i) => (i.date ? i.date.getTime() : now - 12 * 3600e3)));
		const ageH = Math.max(0, (now - newest) / 3600e3);
		// Most-preferred (most centrist) outlet; among its headlines, the one sharing most words with the others.
		const central = (it) => {
			const mine = tokens(it.title);
			return c.items.filter((x) => x.source !== it.source).reduce((n, x) => n + [...tokens(x.title)].filter((w) => mine.has(w)).length, 0);
		};
		const best = [...shown].sort((a, b) => pref(a.source) - pref(b.source) || central(b) - central(a) || (b.date || 0) - (a.date || 0))[0];
		const sportsVotes = c.items.filter((i) => i.sports).length;
		if (filtered(c, sportsVotes * 2 > c.items.length, o)) return null;
		return {
			headline: best.title,
			source: best.source,
			sources: c.sources.size,
			sourceNames: [...c.sources],
			sports: sportsVotes * 2 > c.items.length,
			team: Boolean(o.teamRe && sportsVotes * 2 > c.items.length && c.items.some((i) => o.teamRe.test(i.title)) && c.sources.size >= (o.teamMinSources || 2)),
			local: c.items.every((i) => i.local),
			newest: new Date(newest).toISOString(),
			score: c.sources.size + 1 / (1 + ageH / 6) // coverage dominates; freshness breaks ties
		};
	}).filter(Boolean).sort((a, b) => b.score - a.score);

	const lead = stories.filter((s) => s.sports && s.team).slice(0, o.teamSlots ?? 1); // your team's big story first
	const sports = [...lead, ...stories.filter((s) => s.sports && !lead.includes(s))].slice(0, maxSports);
	const newsCount = Math.max(0, count - sports.length);
	const news = [];
	for (const s of stories) {
		if (news.length >= newsCount) break;
		if (s.sports || (s.local && news.filter((x) => x.local).length >= maxLocal)) continue;
		news.push(s);
	}
	const localHave = news.filter((s) => s.local).length;
	if (localHave < localSlots) {
		const extra = stories.filter((s) => !s.sports && s.local && !news.includes(s)).slice(0, localSlots - localHave);
		for (const e of extra) {
			const drop = [...news].reverse().findIndex((s) => !s.local);
			if (drop < 0) break;
			news.splice(news.length - 1 - drop, 1);
			news.push(e);
		}
		news.sort((a, b) => b.score - a.score);
	}
	return [...news, ...sports.slice(0, count - news.length)].map(({ score, ...s }) => s);
}

module.exports = { tokens, stem, cluster, pick, wordsRe, STOP };
