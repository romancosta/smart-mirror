/* Reads the Pi's CPU temperature from sysfs (millidegrees C). One tiny file read: cheap enough to do every few seconds. */
"use strict";

const fs = require("node:fs");

const DEFAULT_FILE = "/sys/class/thermal/thermal_zone0/temp";

/** "52582\n" → 52.582 (°C); anything implausible → null. */
function parseMilli (text) {
	const t = String(text).trim();
	if (!/^-?\d+$/.test(t)) return null;
	const n = Number(t);
	if (!Number.isFinite(n)) return null;
	const c = n / 1000;
	return c > -40 && c < 150 ? c : null;
}

const toF = (c) => c * 9 / 5 + 32;

/**
 * Keeps the last good reading (fail soft) and says when it went stale.
 * @param {object} deps {file, readFile, now}
 */
class TempReader {
	constructor ({ file = DEFAULT_FILE, readFile = fs.readFileSync, now = Date.now } = {}) {
		Object.assign(this, { file, readFile, now });
		this.last = null; // {c, at}
		this.error = null;
	}

	read () {
		try {
			const c = parseMilli(this.readFile(this.file, "utf8"));
			if (c === null) throw new Error("unexpected value");
			this.last = { c, at: this.now() };
			this.error = null;
		} catch (e) {
			this.error = e.code || e.message;
		}
		return this.last;
	}

	/** What the screen gets: {c|null, stale}. */
	view (staleAfterMs) {
		if (!this.last) return { c: null, stale: Boolean(this.error) };
		return { c: this.last.c, stale: Boolean(this.error) || this.now() - this.last.at > staleAfterMs };
	}
}

module.exports = { TempReader, parseMilli, toF, DEFAULT_FILE };
