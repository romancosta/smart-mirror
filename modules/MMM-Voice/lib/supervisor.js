/* Runs the Python voice assistant (voice/ in this repo) as a child process and keeps it running.
 * It talks back one JSON object per line on stdout; its stderr is plain log text. Pure logic with injected
 * spawn / timers / file check so it's unit-tested without Python. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawn: nodeSpawn } = require("node:child_process");

const REPO = path.join(__dirname, "..", "..", "..");
const SETUP_EXIT = 3; // the assistant's "needs setup, a restart won't help" exit code

class Supervisor {
	/**
	 * @param {object} o
	 * @param {object} o.config      passed to Python as MIRROR_VOICE_CONFIG
	 * @param {Function} o.onEvent   ({event, ...}) for every line the assistant writes
	 * @param {Function} [o.onCommand] async ({name, args}) → {ok, message}: stage-2 mirror commands
	 */
	constructor ({ config, onEvent, onCommand = null, log = console, spawn = nodeSpawn, exists = fs.existsSync, setTimer = setTimeout, repo = REPO }) {
		Object.assign(this, { config, onEvent, onCommand, log, spawn, exists, setTimer, repo });
		this.child = null;
		this.restarts = 0;
		this.stopped = false;
	}

	get python () { return path.join(this.repo, "voice", ".venv", "bin", "python"); }

	start () {
		if (this.stopped || this.child) return;
		if (!this.exists(this.python)) {
			this.log.log("[MMM-Voice] voice assistant not set up yet (run ~/smart-mirror/scripts/setup-voice.sh)");
			this.onEvent({ event: "state", state: "off", message: "not set up" });
			return;
		}
		const env = { ...process.env, MIRROR_VOICE_CONFIG: JSON.stringify(this.config), PYTHONUNBUFFERED: "1" };
		const child = this.spawn(this.python, ["-m", "mirror_voice"], { cwd: path.join(this.repo, "voice"), env, stdio: ["pipe", "pipe", "pipe"] });
		this.child = child;
		const startedAt = Date.now();
		lines(child.stdout, (l) => this.line(l));
		lines(child.stderr, (l) => this.log.log(`[MMM-Voice] ${l}`));
		child.on("error", (e) => this.log.error(`[MMM-Voice] couldn't start the voice assistant: ${e.message}`));
		child.on("exit", (code, signal) => {
			this.child = null;
			if (this.stopped) return;
			if (code === SETUP_EXIT) return; // it already said why (state "off"); a restart won't fix missing keys/mic
			if (Date.now() - startedAt > 5 * 60 * 1000) this.restarts = 0; // ran fine for a while: back to a quick restart
			const wait = Math.min(60, 2 ** this.restarts) * 1000;
			this.restarts += 1;
			this.log.warn(`[MMM-Voice] voice assistant stopped (${signal || `exit ${code}`}); restarting in ${wait / 1000} s`);
			this.onEvent({ event: "state", state: "off", message: "restarting" });
			this.setTimer(() => this.start(), wait);
		});
	}

	line (text) {
		let msg;
		try { msg = JSON.parse(text); } catch { return this.log.log(`[MMM-Voice] ${text}`); }
		if (!msg || typeof msg.event !== "string") return;
		if (msg.event === "command") return this.command(msg);
		this.onEvent(msg);
	}

	async command ({ id, name, args }) {
		let result;
		try {
			result = this.onCommand ? await this.onCommand({ name, args: args || {} }) : { ok: false, message: "Mirror commands aren't available." };
		} catch (e) {
			result = { ok: false, message: e.message || "That didn't work." };
		}
		this.send({ event: "result", id, ...result });
	}

	send (obj) {
		if (this.child && this.child.stdin && this.child.stdin.writable) this.child.stdin.write(`${JSON.stringify(obj)}\n`);
	}

	stop () {
		this.stopped = true;
		if (this.child) this.child.kill("SIGTERM");
	}
}

/** Calls fn for each complete line of a stream. */
function lines (stream, fn) {
	if (!stream) return;
	let buf = "";
	stream.setEncoding?.("utf8");
	stream.on("data", (d) => {
		buf += d;
		let i;
		while ((i = buf.indexOf("\n")) >= 0) {
			const l = buf.slice(0, i).trim();
			buf = buf.slice(i + 1);
			if (l) fn(l);
		}
		if (buf.length > 64 * 1024) buf = ""; // never grow without bound on a line with no end
	});
}

module.exports = { Supervisor, SETUP_EXIT };
