/* Your own recordings of the voice assistant's greetings: data/greetings/<key>.wav (gitignored). When one exists for a
 * greeting line, the mirror plays it instead of the computer voice. The phone converts whatever it recorded (m4a, mp3,
 * wav…) to the one format accepted here, so nothing is converted on the Pi: 16-bit mono PCM WAV at 24 kHz, 0.3–8 s.
 * The key is the first 16 hex digits of SHA-1 of the line's text (NFC): voice/mirror_voice/assistant.py uses the same. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DATA_DIR } = require("./settings");

const RATE = 24000;
const MIN_SECONDS = 0.3;
const MAX_SECONDS = 8;
const MAX_BYTES = 44 + RATE * 2 * MAX_SECONDS + 1024;
const KEY_RE = /^[0-9a-f]{16}$/;

const greetingKey = (text) => crypto.createHash("sha1").update(String(text).normalize("NFC"), "utf8").digest("hex").slice(0, 16);

/** Seconds of audio if `buf` is a WAV the voice can play (PCM, mono, 16-bit, 24 kHz, 0.3–8 s), else null. */
function wavSeconds (buf) {
	if (!Buffer.isBuffer(buf) || buf.length < 44 || buf.length > MAX_BYTES) return null;
	if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") return null;
	let fmt = null; let data = null;
	for (let at = 12; at + 8 <= buf.length;) {
		const id = buf.toString("ascii", at, at + 4);
		const size = buf.readUInt32LE(at + 4);
		const body = at + 8;
		if (id === "fmt " && size >= 16 && body + 16 <= buf.length) {
			fmt = { format: buf.readUInt16LE(body), channels: buf.readUInt16LE(body + 2), rate: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) };
		} else if (id === "data") {
			data = Math.min(size, buf.length - body);
			break;
		}
		at = body + size + (size % 2);
	}
	if (!fmt || data === null || fmt.format !== 1 || fmt.channels !== 1 || fmt.rate !== RATE || fmt.bits !== 16) return null;
	const seconds = data / (RATE * 2);
	return seconds >= MIN_SECONDS && seconds <= MAX_SECONDS ? seconds : null;
}

class GreetingClips {
	constructor (dir = path.join(DATA_DIR, "greetings")) { this.dir = dir; }

	file (key) { return KEY_RE.test(String(key)) ? path.join(this.dir, `${key}.wav`) : null; }

	has (key) {
		const f = this.file(key);
		try { return Boolean(f) && fs.statSync(f).isFile(); } catch { return false; }
	}

	read (key) {
		const f = this.file(key);
		try { return f ? fs.readFileSync(f) : null; } catch { return null; }
	}

	/** Atomic write (temp file + rename), owner-only. Throws 415 for anything but the accepted WAV. */
	save (key, buf) {
		const f = this.file(key);
		if (!f) throw Object.assign(new Error("bad key"), { status: 400 });
		if (wavSeconds(buf) === null) throw Object.assign(new Error("not a usable WAV"), { status: 415 });
		fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
		fs.writeFileSync(`${f}.tmp`, buf, { mode: 0o600 });
		fs.renameSync(`${f}.tmp`, f);
	}

	remove (key) {
		const f = this.file(key);
		if (f) fs.rmSync(f, { force: true });
	}
}

module.exports = { GreetingClips, greetingKey, wavSeconds, RATE, MAX_BYTES, MAX_SECONDS };
