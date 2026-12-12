/* API usage from the mirror's own log (data/voice-usage.jsonl, one line per voice request, written by voice/) plus
 * the ElevenLabs plan's credit count from its API. One shared instance per MagicMirror process: the screen module
 * and the phone page read the same numbers. Keys are read from data/voice.env and never leave this file. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { cost } = require("./pricing");

const DATA_DIR = path.resolve(__dirname, "..", "..", "..", "data");
const VOICE_REFRESH = 15 * 60 * 1000;
const PERIODS = [["day", "Today"], ["week", "Week"], ["month", "Month"], ["year", "Year"], ["all", "All time"]];

const blank = () => ({ cost: 0, calls: 0, searches: 0, chars: 0, stt: 0 });
const pad = (v) => String(v).padStart(2, "0");
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const money = (v) => `$${v.toFixed(2)}`;
const shortDate = (d) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** Claude cost and counts for one log line. Lines from before per-model counts were logged: the configured model. */
function lineTotals (line, defaultModel) {
	const c = line.claude || {};
	const v = line.elevenlabs || {};
	const models = c.models && typeof c.models === "object" ? c.models : { [defaultModel]: c };
	let usd = 0;
	for (const [m, u] of Object.entries(models)) if (u && typeof u === "object") usd += cost(m, u);
	return { cost: usd, calls: Number(c.calls) || 0, searches: Number(c.searches) || 0, chars: Number(v.chars) || 0, stt: Number(v.stt_seconds) || 0 };
}

function readKey (file, name) {
	try {
		const m = fs.readFileSync(file, "utf8").match(new RegExp(`^\\s*${name}\\s*=\\s*['"]?([^'"\\s]+)`, "m"));
		return m ? m[1] : "";
	} catch { return ""; }
}

class Tracker {
	constructor ({ logFile = path.join(DATA_DIR, "voice-usage.jsonl"), keysFile = path.join(DATA_DIR, "voice.env"), defaultModel = "claude-sonnet-5-5", fetch = globalThis.fetch, now = Date.now, log = console } = {}) {
		Object.assign(this, { logFile, keysFile, defaultModel, fetch, now, log });
		this.days = new Map(); // "YYYY-MM-DD" → totals
		this.offset = 0;
		this.rest = "";
		this.voice = null; // {count, limit, resetUnix}
		this.voiceError = null;
		this.voiceAt = 0;
		this.actual = null; // with an Admin API key: {today, month, since, sinceDay} in USD, the organization's real spend
		this.actualAt = 0;
		this.actualError = null;
	}

	/** Reads only what was appended since last time (starts over if the file was replaced or cut). */
	readLog () {
		let size;
		try { size = fs.statSync(this.logFile).size; } catch { return; }
		if (size < this.offset) { this.days.clear(); this.offset = 0; this.rest = ""; }
		if (size === this.offset) return;
		const fd = fs.openSync(this.logFile, "r");
		try {
			const buf = Buffer.alloc(size - this.offset);
			fs.readSync(fd, buf, 0, buf.length, this.offset);
			this.offset = size;
			const lines = (this.rest + buf.toString("utf8")).split("\n");
			this.rest = lines.pop(); // a line still being written
			for (const text of lines) this.add(text);
		} finally { fs.closeSync(fd); }
	}

	add (text) {
		let line;
		try { line = JSON.parse(text); } catch { return; }
		const day = typeof line.at === "string" && /^\d{4}-\d\d-\d\d/.test(line.at) ? line.at.slice(0, 10) : null;
		if (!day) return;
		const t = lineTotals(line, this.defaultModel);
		const d = this.days.get(day) || blank();
		for (const k of Object.keys(d)) d[k] += t[k];
		this.days.set(day, d);
	}

	/** The ElevenLabs plan's credits used / allowed this billing period (at most every 15 min). */
	async refreshVoice (force = false) {
		if (!force && this.now() - this.voiceAt < VOICE_REFRESH) return;
		this.voiceAt = this.now();
		const key = readKey(this.keysFile, "ELEVENLABS_API_KEY");
		if (!key) { this.voice = null; this.voiceError = null; return; }
		try {
			const r = await this.fetch("https://api.elevenlabs.io/v1/user/subscription", { headers: { "xi-api-key": key }, signal: AbortSignal.timeout(10000) });
			if (r.status === 401) throw new Error("the ElevenLabs key can't read the plan (give it the User read permission)");
			if (!r.ok) throw new Error(`ElevenLabs answered ${r.status}`);
			const j = await r.json();
			if (!Number.isFinite(j.character_count) || !Number.isFinite(j.character_limit)) throw new Error("ElevenLabs sent no credit count");
			this.voice = { count: j.character_count, limit: j.character_limit, resetUnix: Number(j.next_character_count_reset_unix) || null };
			this.voiceError = null;
		} catch (e) {
			const msg = e.name === "TimeoutError" ? "ElevenLabs didn't answer" : e.message;
			if (msg !== this.voiceError) this.log.warn(`[MMM-Usage] voice plan check failed: ${msg}`);
			this.voiceError = msg;
		}
	}

	/** Anthropic's own cost report (needs ANTHROPIC_ADMIN_KEY): today, this month and since the credit was loaded.
	 * Report days are UTC days; a request may span at most 31 days, so longer ranges are asked for in pieces. */
	async refreshActual (settings = {}, force = false) {
		const since = settings.since || null;
		if (!force && this.now() - this.actualAt < VOICE_REFRESH && (!this.actual || this.actual.sinceDay === since)) return;
		this.actualAt = this.now();
		const key = readKey(this.keysFile, "ANTHROPIC_ADMIN_KEY");
		if (!key) { this.actual = null; this.actualError = null; return; }
		const total = async (from) => {
			let usd = 0;
			for (let start = from; start < this.now(); start += 31 * 86400000) {
				const end = Math.min(start + 31 * 86400000, this.now());
				const url = `https://api.anthropic.com/v1/organizations/analytics/cost?starting_at=${new Date(start).toISOString().slice(0, 19)}Z${end < this.now() ? `&ending_at=${new Date(end).toISOString().slice(0, 19)}Z` : ""}`;
				const r = await this.fetch(url, { headers: { "x-api-key": key, "anthropic-version": "2026-10-21", "anthropic-beta": "analytics-usage-cost-2026-08-24" }, signal: AbortSignal.timeout(15000) });
				if (r.status === 401 || r.status === 403) throw new Error("Anthropic refused the admin key");
				if (!r.ok) throw new Error(`Anthropic's cost report answered ${r.status}`);
				const j = await r.json();
				for (const row of j.data || []) usd += Number(row.cost && row.cost.amount) / 100 || 0; // cents → dollars
			}
			return usd;
		};
		const day = (d) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
		const now = new Date(this.now());
		try {
			const year = now.getUTCFullYear(); const yearAgo = this.now() - 364 * 86400000; // the report keeps 365 days
			const sinceStart = since ? Math.max(Date.UTC(+since.slice(0, 4), +since.slice(5, 7) - 1, +since.slice(8, 10)), yearAgo, Date.UTC(2026, 0, 1)) : null;
			this.actual = { today: await total(day(now)), month: await total(Date.UTC(year, now.getUTCMonth(), 1)), since: sinceStart === null ? null : await total(sinceStart), sinceDay: since };
			this.actualError = null;
		} catch (e) {
			const msg = e.name === "TimeoutError" ? "Anthropic's cost report didn't answer" : e.message;
			if (msg !== this.actualError) this.log.warn(`[MMM-Usage] cost report failed: ${msg}`);
			this.actualError = msg;
		}
	}

	sum (from) {
		const t = blank();
		for (const [day, d] of this.days) if (!from || day >= from) for (const k of Object.keys(t)) t[k] += d[k];
		return t;
	}

	/** Everything the screen and the phone show. settings: {balance, since, budget} from the phone page. */
	summary (settings = {}) {
		const now = new Date(this.now());
		const monday = new Date(now); monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
		const starts = { day: dayKey(now), week: dayKey(monday), month: `${dayKey(now).slice(0, 7)}-01`, year: `${now.getFullYear()}-01-01`, all: null };
		const periods = PERIODS.map(([key, label]) => ({ key, label, ...this.sum(starts[key]) }));
		const real = this.actual && this.actual.sinceDay === (settings.since || null) ? this.actual : null; // Anthropic's numbers, when there's an admin key
		const month = real ? real.month : periods[2].cost;
		const limits = [];
		if (settings.balance > 0) {
			const used = real && real.since !== null ? real.since : this.sum(settings.since).cost;
			limits.push({ id: "credit", name: "Claude", label: "Claude credit", pct: used / settings.balance * 100, short: `${money(Math.max(0, settings.balance - used))} left`, when: `of ${money(settings.balance)}`, text: `${real ? "" : "about "}${money(Math.max(0, settings.balance - used))} left (${money(settings.balance)}${settings.since ? ` on ${shortDate(new Date(`${settings.since}T12:00:00`))}` : ""})` });
		}
		if (settings.budget > 0) {
			const reset = shortDate(new Date(now.getFullYear(), now.getMonth() + 1, 1));
			limits.push({ id: "budget", name: "Budget", label: "Monthly budget", pct: month / settings.budget * 100, short: `${money(month)} of ${money(settings.budget)}`, when: `resets ${reset}`, text: `${money(month)} of ${money(settings.budget)} this month, resets ${reset}` });
		}
		if (this.voice && this.voice.limit > 0) {
			const v = this.voice;
			const reset = v.resetUnix ? shortDate(new Date(v.resetUnix * 1000)) : null;
			const k = (x) => (x >= 10000 ? `${Math.round(x / 1000)}k` : x.toLocaleString("en-US"));
			limits.push({ id: "voice", name: "Voice", label: "ElevenLabs credits", pct: v.count / v.limit * 100, short: `${k(Math.max(0, v.limit - v.count))} left`, when: reset ? `resets ${reset}` : `of ${k(v.limit)}`, text: `${v.count.toLocaleString("en-US")} of ${v.limit.toLocaleString("en-US")} used${reset ? `, resets ${reset}` : ""}` });
		}
		for (const l of limits) l.pct = Math.round(l.pct * 10) / 10;
		const top = limits.reduce((a, b) => (!a || b.pct > a.pct ? b : a), null);
		const actual = real ? { day: real.today, month: real.month } : null; // whole organization, all keys
		return { periods, limits, top, month, actual, estimated: !real, voiceError: this.voiceError, actualError: this.actualError };
	}
}

let instance = null;
/** The process-wide tracker (MagicMirror runs every node_helper in one process). */
function shared (opts) { return instance || (instance = new Tracker(opts)); }

module.exports = { Tracker, shared, lineTotals, DATA_DIR };
