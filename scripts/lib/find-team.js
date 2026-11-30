// Look up ESPN team ids and print config lines ready to paste into the MMM-TeamSchedule "teams" list.
//   node scripts/lib/find-team.js "miami heat"
"use strict";

function toConfigLine (item) {
	const soccer = item.sport === "soccer";
	// Soccer clubs: use league "all" so every competition (league, cups, Europe) is included.
	return `{ name: "${item.shortDisplayName || item.displayName}", sport: "${item.sport}", league: "${soccer ? "all" : item.league}", id: "${item.id}"${soccer ? ", includeFriendlies: true" : ""} },`;
}

function parse (json, count = 6) {
	return (json.items || []).filter((i) => i.type === "team" && i.id && i.sport && i.league).slice(0, count)
		.map((i) => ({ display: `${i.displayName} (${i.sport}/${i.league})`, line: toConfigLine(i) }));
}

async function main () {
	const q = process.argv.slice(2).join(" ").trim();
	if (!q) throw new Error("usage: find-team.js <team name>");
	const res = await fetch(`https://site.web.api.espn.com/apis/common/v3/search?query=${encodeURIComponent(q)}&limit=8&type=team`, { signal: AbortSignal.timeout(20000) });
	if (!res.ok) throw new Error(`ESPN search: HTTP ${res.status}`);
	const found = parse(await res.json());
	if (!found.length) { console.log("No teams found."); return; }
	for (const f of found) console.log(`${f.display}\n    ${f.line}`);
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { parse, toConfigLine };
