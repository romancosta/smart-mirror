/* Photos sent from the phone page: data/photos/<id>.jpg (gitignored). The phone shrinks and re-encodes each one to
 * JPEG before sending, so only a JPEG of a sane size is accepted; anything else is refused and nothing is written. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DATA_DIR } = require("./settings");

const MAX_BYTES = 3 * 1024 * 1024;
const MIN_BYTES = 1024;
const MAX_PHOTOS = 20;
const ID_RE = /^[0-9a-f]{16}$/; // 12 hex digits of time + 4 random: sorts oldest → newest

/** True for a complete JPEG: SOI + a marker at the start, EOI at the end (ignoring trailing padding). */
function isJpeg (buf) {
	if (!Buffer.isBuffer(buf) || buf.length < MIN_BYTES || buf.length > MAX_BYTES) return false;
	if (buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return false;
	const tail = buf.subarray(Math.max(0, buf.length - 32));
	for (let i = tail.length - 2; i >= 0; i--) if (tail[i] === 0xff && tail[i + 1] === 0xd9) return true;
	return false;
}

class PhotoStore {
	constructor (dir = path.join(DATA_DIR, "photos")) { this.dir = dir; }

	file (id) { return ID_RE.test(String(id)) ? path.join(this.dir, `${id}.jpg`) : null; }

	/** Photo ids, oldest first. */
	list () {
		try { return fs.readdirSync(this.dir).filter((f) => f.endsWith(".jpg")).map((f) => f.slice(0, -4)).filter((id) => ID_RE.test(id)).sort(); } catch { return []; }
	}

	/** When a photo was added (ms), from its id. */
	added (id) { return parseInt(String(id).slice(0, 12), 16); }

	has (id) { return Boolean(this.file(id)) && this.list().includes(id); }

	read (id) {
		const f = this.file(id);
		try { return f ? fs.readFileSync(f) : null; } catch { return null; }
	}

	/** Atomic write (temp file + rename), owner-only. Returns the new id. Throws 415 for a non-JPEG, 409 when full. */
	add (buf) {
		if (!isJpeg(buf)) throw Object.assign(new Error("not a JPEG"), { status: 415 });
		if (this.list().length >= MAX_PHOTOS) throw Object.assign(new Error("full"), { status: 409 });
		fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
		const id = Date.now().toString(16).padStart(12, "0").slice(-12) + crypto.randomBytes(2).toString("hex");
		const tmp = `${this.file(id)}.tmp`;
		fs.writeFileSync(tmp, buf, { mode: 0o600 });
		fs.renameSync(tmp, this.file(id));
		return id;
	}

	remove (id) {
		const f = this.file(id);
		if (f) fs.rmSync(f, { force: true });
	}
}

module.exports = { PhotoStore, isJpeg, MAX_BYTES, MAX_PHOTOS, ID_RE };
