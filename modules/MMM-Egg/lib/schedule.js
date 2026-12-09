/* When may a random animation play? Pure logic with an injected clock / random / file, so it is unit-tested.
 *   - at most `maxPerDay` a day (the day rolls over at local midnight in `timeZone`),
 *   - at least `minGapMinutes` since the last one (60 → never two in the same clock hour, since two plays an
 *     hour or more apart can't share a clock hour),
 *   - only inside the daily `window`,
 *   - spread at random: after each play the next is scheduled minGap + a random 1…extraMinutesMax minutes later.
 * State (today's count, last play, next planned time) is saved to a gitignored file, so a restart can't reset
 * the limits. A play only counts once the screen confirms it started (record()). */
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_FILE = path.resolve(__dirname, "..", "..", "..", "data", "egg-schedule.json");
const MIN = 60 * 1000;

const minutesOf = (hhmm) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || "")); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

function parts (date, timeZone) {
	return Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
		.formatToParts(date).map((p) => [p.type, p.value]));
}
const dayKey = (date, tz) => { const p = parts(date, tz); return `${p.year}-${p.month}-${p.day}`; };

const validIso = (s) => (typeof s === "string" && Number.isFinite(Date.parse(s)) ? new Date(s).toISOString() : null);

class Schedule {
	/**
	 * @param {object} cfg {maxPerDay, minGapMinutes, extraMinutesMax, window: {start, end}|null, timeZone}
	 * @param {object} [deps] {file, now, random, readFile, writeFile, log}
	 */
	constructor (cfg, deps = {}) {
		this.cfg = cfg;
		this.file = deps.file === undefined ? DEFAULT_FILE : deps.file;
		this.now = deps.now || (() => new Date());
		this.random = deps.random || Math.random;
		this.log = deps.log || console;
		this.state = this.load();
	}

	load () {
		const blank = { day: null, count: 0, last: null, next: null };
		if (!this.file) return blank;
		try {
			const r = JSON.parse(fs.readFileSync(this.file, "utf8"));
			return {
				day: /^\d{4}-\d{2}-\d{2}$/.test(r.day) ? r.day : null,
				count: Number.isInteger(r.count) && r.count >= 0 && r.count <= 1000 ? r.count : 0,
				last: validIso(r.last), next: validIso(r.next)
			};
		} catch {
			return blank;
		}
	}

	save () {
		if (!this.file) return;
		try {
			fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
			const tmp = `${this.file}.tmp`;
			fs.writeFileSync(tmp, JSON.stringify(this.state), { mode: 0o600 });
			fs.renameSync(tmp, this.file);
		} catch (e) {
			this.log.warn(`[MMM-Egg] can't save the schedule: ${e.message}`);
		}
	}

	inWindow (now) {
		const w = this.cfg.window;
		if (!w) return true;
		const a = minutesOf(w.start); const b = minutesOf(w.end);
		if (a === null || b === null || a === b) return true;
		const p = parts(now, this.cfg.timeZone);
		const t = Number(p.hour) * 60 + Number(p.minute);
		return a < b ? t >= a && t < b : t >= a || t < b;
	}

	/** A random time `gapMs` + (1…extraMinutesMax min) after `base`. */
	plan (base, gapMs) {
		const extra = 1 + this.random() * Math.max(0, (this.cfg.extraMinutesMax || 0) - 1);
		return new Date(base.getTime() + gapMs + extra * MIN).toISOString();
	}

	/** Is it time to play one now? (Doesn't count it: call record() once the screen actually starts it.) */
	due (now = this.now()) {
		const s = this.state;
		const today = dayKey(now, this.cfg.timeZone);
		if (s.day !== today) { s.day = today; s.count = 0; this.save(); }
		if (s.count >= this.cfg.maxPerDay) return false;
		if (!this.inWindow(now)) return false;
		const gap = this.cfg.minGapMinutes * MIN;
		if (s.last && now - new Date(s.last) < gap) return false;
		// No plan yet, or it went stale (e.g. it fell overnight): plan afresh from now so the window opening isn't a fixed moment.
		if (!s.next || new Date(s.next) < now - 15 * MIN) {
			s.next = this.plan(now, s.last ? Math.max(0, new Date(s.last).getTime() + gap - now.getTime()) : 0);
			this.save();
		}
		return now >= new Date(s.next);
	}

	/** The screen started one. */
	record (now = this.now()) {
		const s = this.state;
		s.day = dayKey(now, this.cfg.timeZone);
		s.count += 1;
		s.last = now.toISOString();
		s.next = this.plan(now, this.cfg.minGapMinutes * MIN);
		this.save();
	}
}

module.exports = { Schedule, DEFAULT_FILE, dayKey };
