/* Team headlines from ESPN's league news feed (?team=<id>). For NFL and college football that feed is mostly
 * league-wide stories tagged with every team, so keep only stories that are really about this team:
 * tagged with at most `maxTeams` teams, or naming it in the headline. Videos ("Media") are skipped. */
"use strict";

const { isPromo } = require("../../MMM-CenterNews/lib/promo");

const BASE = "https://site.api.espn.com/apis/site/v2/sports";

function newsUrl (sport, league, teamId, limit = 50, base = BASE) {
	return `${base.replace(/\/$/, "")}/${sport}/${league}/news?team=${encodeURIComponent(teamId)}&limit=${limit}`;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * @param {object} json      ESPN news response
 * @param {string} teamId
 * @param {object} [opts]    {keywords: string[], maxTeams=3, count=6}
 * @returns {{headline, published}[]} newest first
 */
function pickHeadlines (json, teamId, opts = {}) {
	const { keywords = [], maxTeams = 3, count = 6 } = opts;
	const kw = keywords.filter(Boolean).map((k) => new RegExp(`\\b${esc(k)}\\b`, "i"));
	const seen = new Set();
	const out = [];
	for (const a of (json && json.articles) || []) {
		if (!a || typeof a.headline !== "string" || !a.headline.trim() || a.type === "Media") continue;
		if (isPromo(a.headline, a.links && a.links.web && a.links.web.href)) continue;
		const teams = (a.categories || []).filter((c) => c.type === "team");
		const tagged = teams.some((c) => String(c.teamId) === String(teamId));
		const named = kw.some((r) => r.test(a.headline));
		if (!named && !(tagged && teams.length <= maxTeams)) continue;
		const h = a.headline.trim().replace(/\s+/g, " ");
		if (seen.has(h.toLowerCase())) continue;
		seen.add(h.toLowerCase());
		out.push({ headline: h, published: a.published || null });
	}
	out.sort((x, y) => (Date.parse(y.published) || 0) - (Date.parse(x.published) || 0));
	return out.slice(0, count);
}

/** "12m ago", "3h ago", "2d ago". */
function age (iso, now = new Date()) {
	const t = Date.parse(iso);
	if (!Number.isFinite(t)) return "";
	const m = Math.max(0, Math.round((now - t) / 60000));
	if (m < 60) return `${Math.max(1, m)}m ago`;
	const h = Math.round(m / 60);
	if (h < 48) return `${h}h ago`;
	return `${Math.round(h / 24)}d ago`;
}

module.exports = { newsUrl, pickHeadlines, age };
