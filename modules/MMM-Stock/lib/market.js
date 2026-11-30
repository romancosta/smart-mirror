/* NYSE session status computed locally (holidays + early closes). Used as a fallback/cross-check for the
 * sources that don't report market status. Times are America/New_York. Pure functions. */
"use strict";

const TZ = "America/New_York";
const iso = (y, m, d) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`; // m is 0-based

function nthWeekday (y, m, weekday, n) { // weekday 0=Sun
	const first = new Date(Date.UTC(y, m, 1)).getUTCDay();
	return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
}

function lastWeekday (y, m, weekday) {
	const last = new Date(Date.UTC(y, m + 1, 0));
	return last.getUTCDate() - ((last.getUTCDay() - weekday + 7) % 7);
}

function easter (y) { // anonymous Gregorian algorithm → [month0, day]
	const a = y % 19; const b = Math.floor(y / 100); const c = y % 100;
	const d = Math.floor(b / 4); const e = b % 4; const f = Math.floor((b + 8) / 25);
	const g = Math.floor((b - f + 1) / 3); const h = (19 * a + b - d - g + 15) % 30;
	const i = Math.floor(c / 4); const k = c % 4; const l = (32 + 2 * e + 2 * i - h - k) % 7;
	const m = Math.floor((a + 11 * h + 22 * l) / 451);
	const month = Math.floor((h + l - 7 * m + 114) / 31); const day = ((h + l - 7 * m + 114) % 31) + 1;
	return [month - 1, day];
}

/** Fixed-date holiday: Saturday → observed Friday, Sunday → observed Monday. */
function observed (y, m, d) {
	const dow = new Date(Date.UTC(y, m, d)).getUTCDay();
	if (dow === 6) return iso(y, m, d - 1);
	if (dow === 0) return iso(y, m, d + 1);
	return iso(y, m, d);
}

const cache = new Map();
function holidays (y) {
	if (cache.has(y)) return cache.get(y);
	const h = new Set();
	// New Year's Day on a Saturday is NOT observed on the prior Friday (NYSE rule 7.2).
	if (new Date(Date.UTC(y, 0, 1)).getUTCDay() !== 6) h.add(observed(y, 0, 1));
	h.add(iso(y, 0, nthWeekday(y, 0, 1, 3))); // MLK
	h.add(iso(y, 1, nthWeekday(y, 1, 1, 3))); // Presidents
	const [em, ed] = easter(y);
	h.add(new Date(Date.UTC(y, em, ed - 2)).toISOString().slice(0, 10)); // Good Friday
	h.add(iso(y, 4, lastWeekday(y, 4, 1))); // Memorial
	h.add(observed(y, 5, 19)); // Juneteenth
	h.add(observed(y, 6, 4)); // Independence
	h.add(iso(y, 8, nthWeekday(y, 8, 1, 1))); // Labor
	h.add(iso(y, 10, nthWeekday(y, 10, 4, 4))); // Thanksgiving
	h.add(observed(y, 11, 25)); // Christmas
	cache.set(y, h);
	return h;
}

/** 1:00 PM early closes: day after Thanksgiving, Dec 24 and Jul 3 when they fall Mon–Thu. */
function isEarlyClose (y, m, d) {
	const dow = new Date(Date.UTC(y, m, d)).getUTCDay();
	if (m === 10 && d === nthWeekday(y, 10, 4, 4) + 1) return true;
	return dow >= 1 && dow <= 4 && ((m === 11 && d === 24) || (m === 6 && d === 3));
}

function etParts (now) {
	const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
		timeZone: TZ, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", weekday: "short"
	}).formatToParts(now).map((x) => [x.type, x.value]));
	return { y: +p.year, m: +p.month - 1, d: +p.day, minutes: +p.hour * 60 + +p.minute, weekday: p.weekday };
}

/** @returns {"pre"|"open"|"after"|"closed"} */
function marketStatus (now = new Date()) {
	const { y, m, d, minutes, weekday } = etParts(now);
	if (weekday === "Sat" || weekday === "Sun" || holidays(y).has(iso(y, m, d))) return "closed";
	const early = isEarlyClose(y, m, d);
	const close = early ? 13 * 60 : 16 * 60;
	const afterEnd = early ? 17 * 60 : 20 * 60;
	if (minutes >= 4 * 60 && minutes < 9 * 60 + 30) return "pre";
	if (minutes >= 9 * 60 + 30 && minutes < close) return "open";
	if (minutes >= close && minutes < afterEnd) return "after";
	return "closed";
}

const LABELS = { pre: "PRE-MARKET", open: "MARKET OPEN", after: "AFTER-HOURS", closed: "MARKET CLOSED" };

module.exports = { holidays, isEarlyClose, marketStatus, LABELS };
