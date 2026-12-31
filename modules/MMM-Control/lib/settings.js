/* Phone-page settings: a small JSON file (gitignored) that only ever holds validated values.
 * It is data, never code: nothing here can change config.js, CSS or anything that runs. Unknown or invalid
 * fields are dropped on every load and save, so a hand-edited or corrupted file can't smuggle anything in. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

// <repo>/data/settings.json (this file is <repo>/modules/MMM-Control/lib/settings.js; MagicMirror links the module in).
const DATA_DIR = path.resolve(__dirname, "..", "..", "..", "data");
const DEFAULT_FILE = path.join(DATA_DIR, "settings.json");

const SYMBOL_RE = /^[A-Z]{1,5}(\.[A-Z]{1,2})?$/; // UNH, AAPL, SPY, BRK.B
const TEAM_KEY_RE = /^[0-9]{1,8}$/; // ESPN team id
const MAX_FAVORITES = 8;
const MAX_STOCKS = 5; // tickers shown on the mirror at once
const MAX_NAME = 80;
const MAX_HIDE = 20; // phone-page "hide stories mentioning" words
const SCENES = require("../../MMM-Backdrop/lib/scenes"); // background scene names
const WHEEL = require("../../MMM-Wheel/sketches"); // sketch wheel: valid sketch ids and seasons
const LEVEL_MIN = 10; // background strength, % (dark scenes; 100 = as drawn)
const PHOTO_SECONDS = [5, 120]; // slideshow: seconds per photo
const PHOTO_ID_RE = /^[0-9a-f]{16}$/; // see photo.js
const KEEP_DAYS = [1, 7, 30, 90, 365, 0]; // how long each photo is kept (0 = until removed); 30 unless changed
const DEFAULT_KEEP = 30;
const MAX_GREETINGS = 30; // voice greeting lines with their own chance
const HIDE_RE = /^[\p{L}\p{N}][\p{L}\p{N} .'’&-]{1,29}$/u; // a word or short phrase, 2–30 chars

/** "brk-b " → "BRK.B"; anything else that isn't a plausible US ticker → null. */
function normalizeSymbol (s) {
	if (typeof s !== "string") return null;
	const t = s.trim().toUpperCase().replace(/-/g, ".");
	return SYMBOL_RE.test(t) ? t : null;
}

function defaults () {
	return { version: 1, stock: { list: null, favorites: null }, news: { enabled: false, hide: [] }, sports: { hideOffseason: null }, sounds: { enabled: true, volume: null }, background: { scene: null, level: 50 }, photo: { slideshow: false, seconds: 15, current: null, keep: {} }, usage: { balance: null, since: null, budget: null }, wheel: { seasons: [...WHEEL.SEASONS], noRepeats: false, used: [], last: null }, greetings: { odds: [] }, standings: {} };
}

/** "  chuck   schumer " → "chuck schumer"; null if it isn't a plain word or phrase. */
function normalizeHideWord (w) {
	if (typeof w !== "string") return null;
	const t = w.normalize("NFC").trim().replace(/\s+/g, " ");
	return HIDE_RE.test(t) ? t : null;
}

const cleanText = (s) => (typeof s === "string" ? s.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, MAX_NAME) : null) || null;

function dedupeWords (words) {
	const seen = new Set();
	return words.filter((w) => !seen.has(w.toLowerCase()) && seen.add(w.toLowerCase()));
}

const validSeconds = (v) => Number.isInteger(v) && v >= PHOTO_SECONDS[0] && v <= PHOTO_SECONDS[1];
/** Dollars for the usage reading: 0.01-100000, rounded to cents; anything else → null (not set). */
const validDollars = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0.01 && v <= 100000 ? Math.round(v * 100) / 100 : null);
const DATE_RE = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const validPercent = (v) => Number.isInteger(v) && v >= 0 && v <= 100;
const validLevel = (v) => Number.isInteger(v) && v >= LEVEL_MIN && v <= 100;

/** Always returns a complete, valid settings object built only from fields that pass validation. */
function sanitize (raw) {
	const out = defaults();
	const r = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
	const st = r.stock && typeof r.stock === "object" ? r.stock : {};
	// list: [{symbol, name, assetClass}] in display order, 1–5, no repeats. Older files had one `symbol`: carried over.
	const rawList = Array.isArray(st.list) ? st.list : st.symbol ? [st] : [];
	const list = [];
	for (const it of rawList) {
		const sym = normalizeSymbol(it && it.symbol);
		if (!sym || list.some((x) => x.symbol === sym) || list.length >= MAX_STOCKS) continue;
		list.push({ symbol: sym, name: cleanText(it.name), assetClass: it.assetClass === "etf" || it.assetClass === "stocks" ? it.assetClass : null });
	}
	if (list.length) out.stock.list = list;
	if (Array.isArray(st.favorites)) {
		out.stock.favorites = [...new Set(st.favorites.map(normalizeSymbol).filter(Boolean))].slice(0, MAX_FAVORITES);
	}
	if (r.news && typeof r.news === "object") {
		out.news.enabled = r.news.enabled === true;
		if (Array.isArray(r.news.hide)) out.news.hide = dedupeWords(r.news.hide.map(normalizeHideWord).filter(Boolean)).slice(0, MAX_HIDE);
	}
	if (r.sports && typeof r.sports === "object" && typeof r.sports.hideOffseason === "boolean") out.sports.hideOffseason = r.sports.hideOffseason; // null = config.js's choice
	if (r.sounds && typeof r.sounds === "object") {
		if (typeof r.sounds.enabled === "boolean") out.sounds.enabled = r.sounds.enabled;
		if (Number.isInteger(r.sounds.volume) && r.sounds.volume >= 0 && r.sounds.volume <= 100) out.sounds.volume = r.sounds.volume; // null = leave the system level alone
	}
	if (r.background && typeof r.background === "object") {
		if (Object.hasOwn(SCENES, r.background.scene)) out.background.scene = r.background.scene; // null = off (black)
		if (validLevel(r.background.level)) out.background.level = r.background.level;
	}
	if (r.photo && typeof r.photo === "object") {
		if (typeof r.photo.slideshow === "boolean") out.photo.slideshow = r.photo.slideshow;
		if (validSeconds(r.photo.seconds)) out.photo.seconds = r.photo.seconds;
		if (PHOTO_ID_RE.test(String(r.photo.current))) out.photo.current = r.photo.current;
		const keep = r.photo.keep && typeof r.photo.keep === "object" && !Array.isArray(r.photo.keep) ? r.photo.keep : {};
		for (const [id, d] of Object.entries(keep)) if (PHOTO_ID_RE.test(id) && KEEP_DAYS.includes(d) && d !== DEFAULT_KEEP) out.photo.keep[id] = d;
	}
	if (r.usage && typeof r.usage === "object") {
		out.usage.balance = validDollars(r.usage.balance);
		out.usage.budget = validDollars(r.usage.budget);
		out.usage.since = DATE_RE.test(String(r.usage.since)) ? r.usage.since : null;
	}
	if (r.wheel && typeof r.wheel === "object") {
		const known = (id) => WHEEL.byId(id) !== null;
		if (Array.isArray(r.wheel.seasons)) {
			const seasons = WHEEL.SEASONS.filter((x) => r.wheel.seasons.includes(x));
			if (seasons.length) out.wheel.seasons = seasons; // never none: an empty wheel can't spin
		}
		out.wheel.noRepeats = r.wheel.noRepeats === true;
		if (Array.isArray(r.wheel.used)) out.wheel.used = [...new Set(r.wheel.used.filter(known))];
		if (known(r.wheel.last)) out.wheel.last = r.wheel.last;
	}
	if (r.greetings && Array.isArray(r.greetings.odds)) { // [{text, percent}]: greetings with a set chance (read by voice/mirror_voice too)
		for (const o of r.greetings.odds) {
			if (!o || typeof o.text !== "string" || !o.text || o.text.length > 200 || !validPercent(o.percent)) continue;
			if (out.greetings.odds.length < MAX_GREETINGS && !out.greetings.odds.some((x) => x.text === o.text)) out.greetings.odds.push({ text: o.text, percent: o.percent });
		}
	}
	if (r.standings && typeof r.standings === "object" && !Array.isArray(r.standings)) {
		for (const [k, v] of Object.entries(r.standings)) {
			if (TEAM_KEY_RE.test(k) && Number.isInteger(v) && v >= 0 && v < 10) out.standings[k] = v;
		}
	}
	return out;
}

function load (file = DEFAULT_FILE) {
	try {
		return sanitize(JSON.parse(fs.readFileSync(file, "utf8")));
	} catch {
		return defaults();
	}
}

/** Atomic write (temp file + rename), owner-only permissions. Returns what was actually saved. */
function save (settings, file = DEFAULT_FILE) {
	const clean = sanitize(settings);
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	const tmp = `${file}.${crypto.randomBytes(4).toString("hex")}.tmp`;
	fs.writeFileSync(tmp, `${JSON.stringify(clean, null, 2)}\n`, { mode: 0o600 });
	fs.renameSync(tmp, file);
	return clean;
}

module.exports = { SCENES, WHEEL, validDollars, validPercent, DATE_RE, validLevel, validSeconds, PHOTO_SECONDS, KEEP_DAYS, DEFAULT_KEEP, DATA_DIR, DEFAULT_FILE, SYMBOL_RE, MAX_FAVORITES, MAX_STOCKS, MAX_HIDE, normalizeSymbol, normalizeHideWord, dedupeWords, defaults, sanitize, load, save };
