/* Plays sounds on the Pi (aplay → the ALSA default, i.e. the mirror speakers). One at a time, a few seconds apart,
 * a short queue (extra events are dropped, never stacked), quiet hours, and an on/off switch from the phone page. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawn: nodeSpawn } = require("node:child_process");

const SOUNDS_DIR = path.join(__dirname, "..", "sounds");
const CUSTOM_DIR = path.join(SOUNDS_DIR, "custom"); // gitignored: your own <event>.wav files win

/** "23:00" → minutes after midnight. */
const minutes = (hhmm) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || "")); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

class SoundPlayer {
	/**
	 * @param {object} cfg  {sounds: {event: file|null}, quietHours: {start, end}|null, timeZone, minGapSeconds, maxQueue, command: [bin, ...args]}
	 */
	constructor (cfg, deps = {}) {
		this.cfg = cfg;
		this.spawn = deps.spawn || nodeSpawn;
		this.now = deps.now || (() => new Date());
		this.log = deps.log || console;
		this.exists = deps.exists || fs.existsSync;
		this.soundsDir = deps.soundsDir || SOUNDS_DIR;
		this.customDir = deps.customDir || CUSTOM_DIR;
		this.enabled = true;
		this.queue = [];
		this.busy = false;
		this.lastStart = 0;
		this.missingPlayer = false;
	}

	quiet (now = this.now()) {
		const q = this.cfg.quietHours;
		if (!q) return false;
		const a = minutes(q.start); const b = minutes(q.end);
		if (a === null || b === null || a === b) return false;
		const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: this.cfg.timeZone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(now).map((x) => [x.type, x.value]));
		const t = Number(p.hour) * 60 + Number(p.minute);
		return a < b ? t >= a && t < b : t >= a || t < b; // overnight window (23:00 → 09:00)
	}

	/** The file for an event: sounds/custom/<event>.wav if you added one, else the mapped built-in; null = silent. */
	fileFor (event) {
		const custom = path.join(this.customDir, `${event}.wav`);
		if (this.exists(custom)) return custom;
		const name = (this.cfg.sounds || {})[event];
		if (!name || !/^[a-z0-9-]+$/.test(name)) return null;
		const f = path.join(this.soundsDir, `${name}.wav`);
		return this.exists(f) ? f : null;
	}

	/** @returns {string} what happened: queued | off | quiet | silent | full */
	play (event, { test = false } = {}) {
		if (!test && !this.enabled) return "off";
		if (!test && this.quiet()) return "quiet";
		const file = this.fileFor(event);
		if (!file) return "silent";
		if (this.queue.length >= (this.cfg.maxQueue ?? 3)) return "full";
		this.queue.push({ event, file });
		this.pump();
		return "queued";
	}

	pump () {
		if (this.busy || !this.queue.length) return;
		const wait = Math.max(0, this.lastStart + (this.cfg.minGapSeconds ?? 4) * 1000 - this.now().getTime());
		if (wait > 0) {
			this.busy = true;
			setTimeout(() => { this.busy = false; this.pump(); }, wait).unref?.();
			return;
		}
		const { event, file } = this.queue.shift();
		this.busy = true;
		this.lastStart = this.now().getTime();
		const [bin, ...args] = this.cfg.command || ["aplay", "-q"];
		let done = false;
		let kill = null;
		const finish = () => { if (done) return; done = true; clearTimeout(kill); this.busy = false; this.pump(); };
		let child;
		try {
			child = this.spawn(bin, [...args, file], { stdio: "ignore" });
		} catch (e) {
			this.log.warn(`[MMM-Sounds] can't play ${event}: ${e.message}`);
			return finish();
		}
		kill = setTimeout(() => { try { child.kill(); } catch { /* gone */ } finish(); }, 15000);
		kill.unref?.();
		child.on("error", (e) => {
			if (!this.missingPlayer) this.log.warn(`[MMM-Sounds] ${bin} failed (${e.code || e.message}); sounds are logged only`);
			this.missingPlayer = true;
			finish();
		});
		child.on("exit", finish);
		this.log.log(`[MMM-Sounds] ${event}`);
	}
}

module.exports = { SoundPlayer, minutes, SOUNDS_DIR, CUSTOM_DIR };
