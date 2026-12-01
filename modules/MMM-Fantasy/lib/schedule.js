/* When to poll ESPN. Windows are given as {days:[0-6 (Sun=0)], start:"HH:MM", end:"HH:MM"} in `timeZone`.
 * If end <= start the window runs overnight into the next day, and `days` names the day it STARTS on
 * (so a weekday window of 19:00-01:00 covers Friday night until Saturday 01:00). Pure functions. */
"use strict";

const DEFAULT_WINDOWS = [
	{ days: [1, 2, 3, 4, 5], start: "19:00", end: "01:00" }, // weekday evenings
	{ days: [0, 6], start: "12:00", end: "01:00" } // weekends from noon
];

const hm = (s) => {
	const m = /^(\d{1,2}):(\d{2})$/.exec(s);
	if (!m || +m[1] > 24 || +m[2] > 59) throw new Error(`bad time "${s}" (want HH:MM)`);
	return +m[1] * 60 + +m[2];
};

function etParts (date, timeZone) {
	const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", weekday: "short", hour: "numeric", minute: "numeric" })
		.formatToParts(date).map((x) => [x.type, x.value]));
	return { day: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday), minutes: +p.hour * 60 + +p.minute };
}

function inWindowAt (date, windows, timeZone) {
	const { day, minutes } = etParts(date, timeZone);
	const prev = (day + 6) % 7;
	return windows.some((w) => {
		const s = hm(w.start); const e = hm(w.end);
		if (e > s) return w.days.includes(day) && minutes >= s && minutes < e;
		return (w.days.includes(day) && minutes >= s) || (w.days.includes(prev) && minutes < e);
	});
}

/** In a window, or within `tailMinutes` after one closes (so a final poll catches the last scores). */
function isActive (date, windows, timeZone, tailMinutes = 0) {
	return inWindowAt(date, windows, timeZone) || (tailMinutes > 0 && inWindowAt(new Date(date.getTime() - tailMinutes * 60e3), windows, timeZone));
}

/** ESPN labels the 2026-27 season "2027": Oct-Dec belong to next year's label. */
function seasonFor (date, timeZone = "America/New_York") {
	const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric" }).formatToParts(date).map((x) => [x.type, x.value]));
	return +p.month >= 10 ? +p.year + 1 : +p.year;
}

module.exports = { DEFAULT_WINDOWS, inWindowAt, isActive, seasonFor };
