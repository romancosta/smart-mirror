/* Turn parsed feed items into ranking input: tag source/sports/local, drop opinion pieces, betting promos, old items, filler. */
"use strict";

const { isPromo } = require("./promo");

const SPORTS_RE = /\b(sports?|nfl|nba|mlb|nhl|mls|ncaa|soccer|football|basketball|baseball|hockey|tennis|golf|olympic)/i;
const SKIP_RE = /\b(opinion|editorial|op-ed|commentary|podcast|on this day|horoscope|crossword|quiz|full episode)\b/i;
const SPORTS_FILLER_RE = /\b(odds|predictions?|picks|fantasy|betting|best bets|how to watch|live stream|rankings)\b/i; // sports items only
const PREFIX_RE = /^(live updates?|live|watch|video|listen|breaking|update)\s*[:|–-]\s*/i;

/**
 * @param {object[]} items  from rss.parseFeed
 * @param {object} feed     {name, sports?, local?, rankOnly?, onlyCategories?, skipCategories?}
 * @param {object} o        {now, maxAgeHours}
 */
function prepare (items, feed, { now = new Date(), maxAgeHours = 24 } = {}) {
	const only = (feed.onlyCategories || []).map((c) => c.toLowerCase());
	const skip = (feed.skipCategories || []).map((c) => c.toLowerCase());
	return items.filter((i) => {
		const cats = i.categories.map((c) => c.toLowerCase());
		if (only.length && !cats.some((c) => only.includes(c))) return false;
		if (skip.length && cats.some((c) => skip.includes(c))) return false;
		if (isPromo(i.title, i.link, i.categories)) return false;
		if (SKIP_RE.test(i.title) || /\/opinion\//i.test(i.link) || cats.some((c) => SKIP_RE.test(c))) return false;
		if (i.date && (now - i.date > maxAgeHours * 3600e3 || i.date - now > 3600e3)) return false;
		return i.title.split(" ").length >= 4;
	}).map((i) => ({
		title: i.title.replace(PREFIX_RE, ""),
		link: i.link,
		date: i.date,
		source: feed.name,
		rankOnly: Boolean(feed.rankOnly),
		local: Boolean(feed.local),
		sports: Boolean(feed.sports) || /\/sports?[/_]/i.test(i.link) || SPORTS_RE.test(i.categories.join(" "))
	})).filter((i) => !(i.sports && SPORTS_FILLER_RE.test(i.title)));
}

module.exports = { prepare, SPORTS_RE };
