/* Speaker volume for the phone page: amixer on the mapped scale (-M, what you hear), run as the mirror user
 * (who is in the "audio" group), never through a shell and never with sudo. Only a whole number 0-100 gets through. */
"use strict";

const { execFile: nodeExecFile } = require("node:child_process");

const NAME_RE = /^[A-Za-z0-9_-]{1,32}$/; // ALSA card / control names from config.js

/** "Mono: Playback -1160 [55%] [-11.60dB] [on]" → 55 (first channel); null if absent. */
function parseLevel (out) {
	const m = /\[(\d{1,3})%\]/.exec(String(out || ""));
	return m ? Number(m[1]) : null;
}

const validLevel = (v) => Number.isInteger(v) && v >= 0 && v <= 100;

class Volume {
	/** @param {object} o {card="Headphones", control="PCM", execFile, timeoutMs} */
	constructor ({ card = "Headphones", control = "PCM", execFile = nodeExecFile, timeoutMs = 5000 } = {}) {
		if (!NAME_RE.test(card) || !NAME_RE.test(control)) throw new Error(`bad audio card/control name: ${card}/${control}`);
		Object.assign(this, { card, control, execFile, timeoutMs });
	}

	run (args) {
		return new Promise((resolve, reject) => {
			this.execFile("amixer", ["-c", this.card, "-M", ...args], { timeout: this.timeoutMs }, (err, stdout) => (err ? reject(err) : resolve(String(stdout || ""))));
		});
	}

	/** Current level 0-100 (mapped), or null if it can't be read. */
	async get () {
		return parseLevel(await this.run(["sget", this.control]));
	}

	async set (level) {
		if (!validLevel(level)) throw new Error("volume must be a whole number 0-100");
		await this.run(["-q", "sset", this.control, `${level}%`, "unmute"]);
		return level;
	}
}

module.exports = { Volume, parseLevel, validLevel };
