/* NOAA CO-OPS tide predictions: URL building, parsing, and "what to show now". No MagicMirror deps. */
"use strict";

const DEFAULT_BASE = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter";

function ymd (d, timeZone) {
	return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** "YYYY-MM-DD HH:mm" wall-clock in timeZone (sortable string, same shape as NOAA's lst_ldt times). */
function localStamp (d, timeZone) {
	const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
		timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit"
	}).formatToParts(d).map((x) => [x.type, x.value]));
	return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/** Request for hi/lo predictions from today (in timeZone) through `days` days. */
function buildUrl (cfg, now = new Date()) {
	const q = new URLSearchParams({
		product: "predictions",
		application: "smart_mirror",
		station: cfg.station,
		begin_date: ymd(now, cfg.timeZone).replaceAll("-", ""),
		range: String(24 * (cfg.days || 2)),
		datum: cfg.datum,
		time_zone: "lst_ldt",
		units: cfg.units,
		interval: "hilo",
		format: "json"
	});
	return `${(cfg.apiBase || DEFAULT_BASE)}?${q}`;
}

/** @returns {{stamp:string,date:string,hhmm:string,type:"H"|"L",height:number}[]} ascending */
function parsePredictions (json) {
	if (json && json.error) throw new Error(`NOAA: ${String(json.error.message || "error").trim()}`);
	if (!json || !Array.isArray(json.predictions)) throw new Error("NOAA: unexpected response (no predictions)");
	const out = [];
	for (const p of json.predictions) {
		const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/.exec(p.t || "");
		const height = Number(p.v);
		if (!m || (p.type !== "H" && p.type !== "L") || !Number.isFinite(height)) continue;
		out.push({ stamp: p.t, date: m[1], hhmm: m[2], type: p.type, height });
	}
	if (!out.length) throw new Error("NOAA: empty predictions");
	return out.sort((a, b) => (a.stamp < b.stamp ? -1 : 1));
}

async function fetchPredictions (cfg, { fetchImpl = globalThis.fetch, now = new Date() } = {}) {
	const res = await fetchImpl(buildUrl(cfg, now), {
		headers: { Accept: "application/json" },
		signal: AbortSignal.timeout(cfg.requestTimeout || 15000)
	});
	if (!res.ok) throw new Error(`NOAA: HTTP ${res.status}`);
	return parsePredictions(await res.json());
}

function time12 (hhmm) {
	const [h, m] = hhmm.split(":").map(Number);
	return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

function nextDay (date) {
	const d = new Date(`${date}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + 1);
	return d.toISOString().slice(0, 10);
}

/**
 * Display model for `now`: today's highs (prominent) and lows (dim), flagging ones already past, plus the next
 * high if all of today's have passed (it may be tomorrow).
 */
function summarize (events, now, cfg) {
	const today = ymd(now, cfg.timeZone);
	const nowStamp = localStamp(now, cfg.timeZone);
	const fmt = (e) => ({
		time: time12(e.hhmm),
		height: `${e.height.toFixed(1)} ${cfg.units === "metric" ? "m" : "ft"}`,
		past: e.stamp < nowStamp
	});
	const todays = events.filter((e) => e.date === today);
	const highs = todays.filter((e) => e.type === "H").map(fmt);
	const lows = todays.filter((e) => e.type === "L").map(fmt);
	let nextHigh = null;
	if (highs.length && highs.every((h) => h.past)) {
		const n = events.find((e) => e.type === "H" && e.stamp >= nowStamp);
		if (n) nextHigh = { ...fmt(n), day: n.date === nextDay(today) ? "Tomorrow" : n.date };
	}
	return { covered: todays.length > 0, highs, lows, nextHigh };
}

module.exports = { DEFAULT_BASE, ymd, localStamp, buildUrl, parsePredictions, fetchPredictions, time12, summarize };
