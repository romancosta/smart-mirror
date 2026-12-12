/* The one photo sent from the phone page: data/photo.jpg (gitignored). The phone shrinks and re-encodes it to JPEG
 * before sending, so only a JPEG of a sane size is accepted; anything else is refused without touching the old one. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DATA_DIR } = require("./settings");

const MAX_BYTES = 3 * 1024 * 1024;
const MIN_BYTES = 1024;

/** True for a complete JPEG: SOI + a marker at the start, EOI at the end (ignoring trailing padding). */
function isJpeg (buf) {
	if (!Buffer.isBuffer(buf) || buf.length < MIN_BYTES || buf.length > MAX_BYTES) return false;
	if (buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return false;
	const tail = buf.subarray(Math.max(0, buf.length - 32));
	for (let i = tail.length - 2; i >= 0; i--) if (tail[i] === 0xff && tail[i + 1] === 0xd9) return true;
	return false;
}

class PhotoStore {
	constructor (file = path.join(DATA_DIR, "photo.jpg")) { this.file = file; }

	/** {present, version}: version changes with every new photo (the phone uses it to refresh its thumbnail). */
	info () {
		try { return { present: true, version: Math.round(fs.statSync(this.file).mtimeMs) }; } catch { return { present: false, version: 0 }; }
	}

	read () {
		try { return fs.readFileSync(this.file); } catch { return null; }
	}

	/** Atomic replace (temp file + rename), owner-only. Throws on anything that isn't a plain JPEG. */
	save (buf) {
		if (!isJpeg(buf)) throw Object.assign(new Error("not a JPEG"), { status: 415 });
		fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
		const tmp = `${this.file}.${crypto.randomBytes(4).toString("hex")}.tmp`;
		fs.writeFileSync(tmp, buf, { mode: 0o600 });
		fs.renameSync(tmp, this.file);
	}

	clear () {
		fs.rmSync(this.file, { force: true });
	}

	/** As a data URL for the mirror page (sent over MagicMirror's socket), or null. */
	dataUrl () {
		const buf = this.read();
		return buf && isJpeg(buf) ? `data:image/jpeg;base64,${buf.toString("base64")}` : null;
	}
}

module.exports = { PhotoStore, isJpeg, MAX_BYTES };
