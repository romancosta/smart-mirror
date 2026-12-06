/* NBA scoreboard (ESPN public API): live status of today's games, for the matchup panel. */
"use strict";

const URL = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard";

/** "2026-12-06" → the scoreboard URL for that (ET) day. */
const scoreboardUrl = (isoDate) => `${URL}?dates=${String(isoDate).replace(/-/g, "")}`;

/** → {"<ESPN team id>": {state: "pre"|"in"|"post", detail: "Q3 4:12" | "Final" | …}}. Fantasy proTeamId = ESPN team id. */
function parseScoreboard (json) {
	const out = {};
	for (const ev of (json && json.events) || []) {
		const c = (ev.competitions || [])[0];
		const t = c && c.status && c.status.type;
		if (!t) continue;
		for (const side of c.competitors || []) {
			const id = side.team && side.team.id;
			if (id) out[String(id)] = { state: t.state, detail: t.state === "post" ? "Final" : String(t.shortDetail || "").slice(0, 24) };
		}
	}
	return out;
}

async function fetchScoreboard (isoDate, { fetchImpl = globalThis.fetch, timeout = 10000 } = {}) {
	const res = await fetchImpl(scoreboardUrl(isoDate), { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(timeout) });
	if (!res.ok) throw new Error(`scoreboard HTTP ${res.status}`);
	return parseScoreboard(await res.json());
}

module.exports = { scoreboardUrl, parseScoreboard, fetchScoreboard };
