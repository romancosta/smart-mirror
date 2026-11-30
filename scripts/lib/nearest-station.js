// Rank NOAA tide-prediction stations by distance from a point.
//   node scripts/lib/nearest-station.js <lat> <lon> [count]     (prints "id<TAB>name<TAB>km<TAB>type")
"use strict";

function km (a, b, c, d) {
	const r = Math.PI / 180; const R = 6371;
	const h = Math.sin(((c - a) * r) / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(((d - b) * r) / 2) ** 2;
	return 2 * R * Math.asin(Math.sqrt(h));
}

function rank (stations, lat, lon, count = 5) {
	return stations
		.map((s) => ({ id: s.id, name: s.name, state: s.state, type: s.type === "R" ? "reference" : "subordinate", km: km(lat, lon, Number(s.lat), Number(s.lng)) }))
		.sort((x, y) => x.km - y.km)
		.slice(0, count);
}

async function main () {
	const [lat, lon, count] = process.argv.slice(2).map(Number);
	if (![lat, lon].every(Number.isFinite)) throw new Error("usage: nearest-station.js <lat> <lon> [count]");
	const res = await fetch("https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations.json?type=tidepredictions", { signal: AbortSignal.timeout(30000) });
	if (!res.ok) throw new Error(`NOAA station list: HTTP ${res.status}`);
	for (const s of rank((await res.json()).stations, lat, lon, count || 5)) console.log(`${s.id}\t${s.name}, ${s.state}\t${s.km.toFixed(1)}\t${s.type}`);
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { km, rank };
