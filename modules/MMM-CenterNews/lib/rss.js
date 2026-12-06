/* Minimal RSS 2.0 / Atom item reader (no dependency, nothing executed): title, link, date, categories.
 * Feed text is untrusted: we only pull plain text out of it, strip any markup, and cap sizes. */
"use strict";

const MAX_ITEMS = 120;

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…" };

function decode (s) {
	return String(s)
		.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
		.replace(/<[^>]*>/g, " ") // markup inside a title → text
		.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
			if (e[0] === "#") {
				const cp = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
				return Number.isFinite(cp) && cp > 31 && cp < 0x110000 ? String.fromCodePoint(cp) : " ";
			}
			return ENTITIES[e.toLowerCase()] ?? m;
		})
		.replace(/<[^>]*>/g, " ") // entity-encoded markup (&lt;b&gt;) decoded above
		.replace(/[\u0000-\u001f\u007f]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

function tag (block, names) {
	for (const n of names) {
		const m = new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, "i").exec(block);
		if (m) return decode(m[1]);
	}
	return "";
}

function allTags (block, name) {
	const out = [];
	const re = new RegExp(`<${name}(\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${name}>)`, "gi");
	let m;
	while ((m = re.exec(block))) {
		const term = m[1] && /\bterm="([^"]*)"/.exec(m[1]);
		const v = decode(m[2] || (term && term[1]) || "");
		if (v) out.push(v);
	}
	return out;
}

/** Date strings without a zone (seen in NBC 6's feed) are wall-clock time in `timeZone`. */
function parseDate (s, timeZone = "America/New_York") {
	if (!s) return null;
	const hasZone = /(GMT|UTC|Z|[+-]\d{2}:?\d{2}|\b[ECMP][SD]T)\s*$/i.test(s.trim());
	const t = Date.parse(s);
	if (!Number.isFinite(t)) return null;
	if (hasZone) return new Date(t);
	// Treat the parsed UTC value as local wall time in timeZone: shift by that zone's offset at that moment.
	const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
		.formatToParts(new Date(t)).map((p) => [p.type, p.value]));
	const asLocal = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
	const wall = new Date(t);
	const naive = Date.UTC(wall.getFullYear(), wall.getMonth(), wall.getDate(), wall.getHours(), wall.getMinutes(), wall.getSeconds());
	return new Date(naive - (asLocal - t));
}

/** @returns {{title, link, date: Date|null, categories: string[]}[]} */
function parseFeed (xml, { timeZone } = {}) {
	const text = String(xml || "");
	const blocks = text.match(/<item[\s>][\s\S]*?<\/item>/gi) || text.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
	return blocks.slice(0, MAX_ITEMS).map((b) => {
		let link = tag(b, ["link"]);
		if (!link) { const m = /<link[^>]*href="([^"]+)"/i.exec(b); link = m ? decode(m[1]) : ""; }
		return {
			title: tag(b, ["title"]).slice(0, 300),
			link: /^https?:\/\//i.test(link) ? link.slice(0, 500) : "",
			date: parseDate(tag(b, ["pubDate", "published", "updated", "dc:date"]), timeZone),
			categories: allTags(b, "category").slice(0, 10)
		};
	}).filter((i) => i.title);
}

/** ESPN's JSON news API (site.api.espn.com/.../news): same item shape as parseFeed. Video ("Media") items skipped. */
function parseEspnNews (json) {
	const arts = json && Array.isArray(json.articles) ? json.articles : [];
	return arts.slice(0, MAX_ITEMS).filter((a) => a && a.type !== "Media" && typeof a.headline === "string").map((a) => {
		const link = a.links && a.links.web && typeof a.links.web.href === "string" ? a.links.web.href : "";
		const t = Date.parse(a.published);
		return {
			title: decode(a.headline).slice(0, 300),
			link: /^https?:\/\//i.test(link) ? link.slice(0, 500) : "",
			date: Number.isFinite(t) ? new Date(t) : null,
			categories: []
		};
	}).filter((i) => i.title);
}

module.exports = { parseFeed, parseEspnNews, parseDate, decode };
