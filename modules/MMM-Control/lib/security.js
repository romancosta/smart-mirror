/* Basic, solid protection for the phone page (a home gadget, not a bank):
 *  - LAN only: MagicMirror's ipWhitelist runs before these routes.
 *  - Host check: only names that mean "this mirror" (IP literal, mirror.local, localhost…). Stops DNS-rebinding pages.
 *  - Origin check on every POST, plus a per-session CSRF token in a header, plus JSON-only bodies.
 *  - Optional PIN (CONTROL_PIN in .env). A signed, HttpOnly, SameSite=Strict cookie remembers the phone for 30 days;
 *    changing the PIN logs every phone out.
 *  - Rate limits: PIN attempts and commands, per client address. */
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");

const COOKIE = "mirror_control";
const b64url = (buf) => Buffer.from(buf).toString("base64url");
const hmac = (key, s) => crypto.createHmac("sha256", key).update(s).digest();
const sameBytes = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);

/** Secret for signing cookies: 32 random bytes in <repo>/data/control-secret (mode 600), created on first use. */
function loadSecret (file) {
	try {
		const s = fs.readFileSync(file, "utf8").trim();
		if (/^[0-9a-f]{64}$/.test(s)) return Buffer.from(s, "hex");
	} catch { /* create below */ }
	const s = crypto.randomBytes(32);
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	fs.writeFileSync(file, `${s.toString("hex")}\n`, { mode: 0o600 });
	return s;
}

/** PIN: 4–8 digits, or empty for "no PIN". Anything else is treated as a misconfiguration and refused loudly. */
function parsePin (raw) {
	const p = String(raw ?? "").trim();
	if (p === "") return "";
	if (!/^[0-9]{4,8}$/.test(p)) throw new Error("CONTROL_PIN must be 4 to 8 digits");
	return p;
}

class RateLimiter {
	constructor (limit, windowMs, now = Date.now) { Object.assign(this, { limit, windowMs, now, hits: new Map() }); }

	/** Records one hit for key; returns false once the key is over its limit for the current window. */
	hit (key) {
		const t = this.now();
		const h = (this.hits.get(key) || []).filter((x) => t - x < this.windowMs);
		h.push(t);
		this.hits.set(key, h);
		if (this.hits.size > 1000) this.hits.delete(this.hits.keys().next().value); // bounded memory
		return h.length <= this.limit;
	}

	count (key) {
		const t = this.now();
		return (this.hits.get(key) || []).filter((x) => t - x < this.windowMs).length;
	}

	reset (key) { this.hits.delete(key); }
}

class Security {
	/**
	 * @param {object} o
	 * @param {Buffer} o.secret      signing key
	 * @param {string} o.pin         "" = no PIN
	 * @param {string[]} [o.allowedHosts] extra host names (without port) the page may be reached by
	 * @param {number} [o.sessionDays]
	 */
	constructor ({ secret, pin = "", allowedHosts = [], sessionDays = 30, now = Date.now, hostname = os.hostname() }) {
		this.secret = secret;
		this.pin = parsePin(pin);
		this.now = now;
		this.maxAge = sessionDays * 24 * 3600 * 1000;
		this.hosts = new Set(["localhost", "mirror.local", `${hostname}.local`, hostname, ...allowedHosts].map((h) => h.toLowerCase()));
		// A session counts as "logged in" only for the PIN it was issued under.
		this.pinTag = this.pin ? b64url(hmac(secret, `pin|${this.pin}`)).slice(0, 16) : "";
	}

	get pinRequired () { return Boolean(this.pin); }

	/** Host header must name this mirror: an IP literal or a known name. Defeats DNS rebinding from a web page. */
	hostOk (req) {
		const raw = String(req.headers.host || "").toLowerCase();
		if (!raw) return false;
		let host;
		try { host = new URL(`http://${raw}`).hostname; } catch { return false; }
		if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
		if (/^\[[0-9a-f:.]+\]$/.test(host)) return true;
		return this.hosts.has(host);
	}

	/** Browsers send Origin on every fetch() POST; it must be this same page. */
	originOk (req) {
		const o = req.headers.origin;
		if (!o || o === "null") return false;
		try {
			const u = new URL(o);
			return (u.protocol === "http:" || u.protocol === "https:") && u.host.toLowerCase() === String(req.headers.host || "").toLowerCase();
		} catch { return false; }
	}

	sign (payload) {
		const body = b64url(JSON.stringify(payload));
		return `${body}.${b64url(hmac(this.secret, body))}`;
	}

	unsign (token) {
		if (typeof token !== "string" || token.length > 512) return null;
		const [body, sig] = token.split(".");
		if (!body || !sig) return null;
		if (!sameBytes(Buffer.from(sig), Buffer.from(b64url(hmac(this.secret, body))))) return null;
		try { return JSON.parse(Buffer.from(body, "base64url").toString("utf8")); } catch { return null; }
	}

	/** The request's session, or null. {sid, authed} */
	session (req) {
		const m = String(req.headers.cookie || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
		const p = m && this.unsign(m[1]);
		if (!p || typeof p.sid !== "string" || typeof p.exp !== "number" || p.exp < this.now()) return null;
		return { sid: p.sid, exp: p.exp, authed: !this.pin || p.pin === this.pinTag };
	}

	newSession (authed = false) {
		return { sid: b64url(crypto.randomBytes(16)), exp: this.now() + this.maxAge, authed: !this.pin || authed };
	}

	cookie (sess) {
		const token = this.sign({ sid: sess.sid, exp: sess.exp, pin: sess.authed ? this.pinTag : "" });
		return `${COOKIE}=${token}; Path=/control; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(this.maxAge / 1000)}`;
	}

	csrf (sess) { return b64url(hmac(this.secret, `csrf|${sess.sid}`)); }

	csrfOk (req, sess) {
		const t = req.headers["x-csrf-token"];
		return typeof t === "string" && sameBytes(Buffer.from(t), Buffer.from(this.csrf(sess)));
	}

	pinOk (candidate) {
		if (!this.pin) return true;
		const a = crypto.createHash("sha256").update(String(candidate ?? "")).digest();
		const b = crypto.createHash("sha256").update(this.pin).digest();
		return crypto.timingSafeEqual(a, b);
	}
}

module.exports = { COOKIE, Security, RateLimiter, loadSecret, parsePin };
