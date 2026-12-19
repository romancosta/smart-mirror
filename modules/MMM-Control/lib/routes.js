/* HTTP routes for the phone page, mounted on MagicMirror's own Express app (so its LAN-only ipWhitelist applies).
 *   GET  /control              the page (static HTML/JS/CSS from ../page, never built from data)
 *   GET  /control/api/state    current settings + a CSRF token (creates the session cookie)
 *   POST /control/api/<cmd>    one validated command; JSON body ≤ 2 KB
 *   POST /control/api/photo    add a photo (body: a JPEG the phone already shrank, ≤ 3 MB)
 *   GET  /control/api/photo/<id>  one photo, for the phone (logged in) or the mirror itself (loopback)
 *   POST /control/api/greeting/<key>  your recording of a greeting line (body: a WAV the phone already converted, ≤ ~400 KB)
 *   GET  /control/api/greeting/<key>  that recording, to listen to on the phone (logged in)
 * Every handler validates its input against a fixed list; nothing here writes code, config.js or CSS. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const PAGE_DIR = path.join(__dirname, "..", "page");
const STATIC = {
	"/control": ["index.html", "text/html; charset=utf-8"],
	"/control/": ["index.html", "text/html; charset=utf-8"],
	"/control/app.js": ["app.js", "text/javascript; charset=utf-8"],
	"/control/app.css": ["app.css", "text/css; charset=utf-8"]
};
const MAX_BODY = 2048;

function hardenHeaders (res) {
	res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
	res.setHeader("X-Content-Type-Options", "nosniff");
	res.setHeader("X-Frame-Options", "DENY");
	res.setHeader("Referrer-Policy", "no-referrer");
	res.setHeader("Cache-Control", "no-store");
}

function send (res, status, obj, extraHeaders = {}) {
	hardenHeaders(res);
	for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
	res.statusCode = status;
	res.setHeader("Content-Type", "application/json; charset=utf-8");
	res.end(JSON.stringify(obj));
}

/** Reads a small JSON object body. Rejects other content types, oversize bodies, and non-objects. */
function readJson (req) {
	return new Promise((resolve, reject) => {
		if (!/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) return reject(Object.assign(new Error("JSON only"), { status: 415 }));
		if (req.body !== undefined && typeof req.body === "object") return resolve(req.body); // already parsed upstream
		const tooLarge = () => Object.assign(new Error("too large"), { status: 413 });
		if (Number(req.headers["content-length"]) > MAX_BODY) { req.resume(); return reject(tooLarge()); }
		let size = 0; const chunks = [];
		req.on("data", (c) => {
			size += c.length;
			if (size > MAX_BODY) { chunks.length = 0; return; } // keep draining, keep nothing
			chunks.push(c);
		});
		req.on("end", () => {
			if (size > MAX_BODY) return reject(tooLarge());
			try {
				const v = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
				if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("object expected");
				resolve(v);
			} catch { reject(Object.assign(new Error("bad JSON"), { status: 400 })); }
		});
		req.on("error", reject);
	});
}

/** Reads a raw body up to `max` bytes; oversize → 413 (the rest is drained and dropped). */
function readRaw (req, max) {
	return new Promise((resolve, reject) => {
		const tooLarge = () => Object.assign(new Error("too large"), { status: 413 });
		if (Number(req.headers["content-length"]) > max) { req.resume(); return reject(tooLarge()); }
		let size = 0; const chunks = [];
		req.on("data", (c) => {
			size += c.length;
			if (size > max) { chunks.length = 0; return; }
			chunks.push(c);
		});
		req.on("end", () => (size > max ? reject(tooLarge()) : resolve(Buffer.concat(chunks))));
		req.on("error", reject);
	});
}

const clientKey = (req) => String(req.ip || (req.socket && req.socket.remoteAddress) || "?");

/**
 * @param {object} app   Express app
 * @param {object} d     { security, loginLimiter, commandLimiter, commands: {name: async (body, ctx) => result}, state: (ctx) => object, photo, log }
 *                       photo (optional): { read: (id) => Buffer|null, upload: (buf) => result, maxBytes }
 *                       greeting (optional): { read: (key) => Buffer|null, upload: (key, buf) => result, maxBytes }
 */
function register (app, d) {
	const { security, loginLimiter, commandLimiter, commands, state, photo, greeting, log } = d;

	const guardHost = (req, res) => {
		if (security.hostOk(req)) return true;
		send(res, 403, { ok: false, error: "Open this page by the mirror's address (mirror.local or its IP)." });
		return false;
	};

	for (const [route, [file, type]] of Object.entries(STATIC)) {
		app.get(route, (req, res) => {
			if (!guardHost(req, res)) return;
			hardenHeaders(res);
			res.setHeader("Content-Type", type);
			res.end(fs.readFileSync(path.join(PAGE_DIR, file)));
		});
	}

	app.get("/control/api/state", (req, res) => {
		if (!guardHost(req, res)) return;
		let sess = security.session(req);
		const headers = {};
		if (!sess) { sess = security.newSession(false); headers["Set-Cookie"] = security.cookie(sess); }
		const base = { ok: true, csrf: security.csrf(sess), pinRequired: security.pinRequired, authed: sess.authed };
		send(res, 200, sess.authed ? { ...base, ...state() } : base, headers);
	});

	if (photo) {
		const loopback = (req) => /^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/.test(String(req.socket && req.socket.remoteAddress));
		app.get("/control/api/photo/:id", (req, res) => { // the phone's thumbnails (session cookie) and the mirror page (same machine)
			if (!guardHost(req, res)) return;
			const sess = security.session(req);
			if (!loopback(req) && !(sess && sess.authed)) return send(res, 401, { ok: false, error: "PIN required." });
			const buf = photo.read(String(req.params.id));
			if (!buf) return send(res, 404, { ok: false, error: "No photo." });
			hardenHeaders(res);
			res.setHeader("Cache-Control", "private, max-age=604800, immutable"); // an id never gets new content
			res.setHeader("Content-Type", "image/jpeg");
			res.end(buf);
		});

		app.post("/control/api/photo", async (req, res, next) => {
			if (/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) return next(); // {action: "clear"}: an ordinary command
			if (!guardHost(req, res)) return;
			if (!security.originOk(req)) return send(res, 403, { ok: false, error: "Cross-site request refused." });
			const sess = security.session(req);
			if (!sess || !security.csrfOk(req, sess)) return send(res, 403, { ok: false, error: "Session expired: reload the page." });
			if (!sess.authed) return send(res, 401, { ok: false, error: "PIN required." });
			if (!commandLimiter.hit(clientKey(req))) return send(res, 429, { ok: false, error: "Slow down a little." });
			if (!/^image\/jpeg$/i.test(String(req.headers["content-type"] || "").split(";")[0].trim())) return send(res, 415, { ok: false, error: "Send a JPEG." });
			try {
				const result = photo.upload(await readRaw(req, photo.maxBytes));
				send(res, 200, { ok: true, ...result, ...state() });
			} catch (e) {
				if (!e.status && !e.userError) log.error(`[MMM-Control] photo: ${e.stack || e}`);
				send(res, e.status || 400, { ok: false, error: e.userError ? e.message : e.status === 413 ? "Photo too large." : e.status === 415 ? "That isn't a photo the mirror can show." : "That didn't work." });
			}
		});
	}

	if (greeting) {
		app.get("/control/api/greeting/:key", (req, res) => {
			if (!guardHost(req, res)) return;
			const sess = security.session(req);
			if (!(sess && sess.authed)) return send(res, 401, { ok: false, error: "PIN required." });
			const buf = greeting.read(String(req.params.key));
			if (!buf) return send(res, 404, { ok: false, error: "No recording." });
			hardenHeaders(res);
			res.setHeader("Content-Type", "audio/wav");
			res.end(buf);
		});

		app.post("/control/api/greeting/:key", async (req, res) => {
			if (!guardHost(req, res)) return;
			if (!security.originOk(req)) return send(res, 403, { ok: false, error: "Cross-site request refused." });
			const sess = security.session(req);
			if (!sess || !security.csrfOk(req, sess)) return send(res, 403, { ok: false, error: "Session expired: reload the page." });
			if (!sess.authed) return send(res, 401, { ok: false, error: "PIN required." });
			if (!commandLimiter.hit(clientKey(req))) return send(res, 429, { ok: false, error: "Slow down a little." });
			if (!/^audio\/(wav|x-wav|wave)$/i.test(String(req.headers["content-type"] || "").split(";")[0].trim())) return send(res, 415, { ok: false, error: "Send a WAV." });
			try {
				const result = greeting.upload(String(req.params.key), await readRaw(req, greeting.maxBytes));
				send(res, 200, { ok: true, ...result, ...state() });
			} catch (e) {
				if (!e.status && !e.userError) log.error(`[MMM-Control] greeting: ${e.stack || e}`);
				send(res, e.status || 400, { ok: false, error: e.userError ? e.message : e.status === 413 ? "Recording too long (8 seconds at most)." : "That didn't work." });
			}
		});
	}

	app.post("/control/api/:cmd", async (req, res) => {
		if (!guardHost(req, res)) return;
		const ip = clientKey(req);
		if (!security.originOk(req)) return send(res, 403, { ok: false, error: "Cross-site request refused." });
		const sess = security.session(req);
		if (!sess || !security.csrfOk(req, sess)) return send(res, 403, { ok: false, error: "Session expired: reload the page." });
		const cmd = String(req.params.cmd || "");
		let body;
		try { body = await readJson(req); } catch (e) { return send(res, e.status || 400, { ok: false, error: e.message }); }

		if (cmd === "login") {
			if (loginLimiter.count(ip) >= loginLimiter.limit) return send(res, 429, { ok: false, error: "Too many wrong PINs. Try again in 15 minutes." });
			if (!security.pinOk(body.pin)) {
				loginLimiter.hit(ip);
				log.warn(`[MMM-Control] wrong PIN from ${ip}`);
				return send(res, 401, { ok: false, error: "Wrong PIN." });
			}
			loginLimiter.reset(ip);
			const fresh = security.newSession(true);
			return send(res, 200, { ok: true, csrf: security.csrf(fresh) }, { "Set-Cookie": security.cookie(fresh) });
		}

		if (!sess.authed) return send(res, 401, { ok: false, error: "PIN required." });
		if (!commandLimiter.hit(ip)) return send(res, 429, { ok: false, error: "Slow down a little." });
		const fn = Object.hasOwn(commands, cmd) ? commands[cmd] : null;
		if (!fn) return send(res, 404, { ok: false, error: "Unknown command." });
		try {
			const result = await fn(body, { ip });
			send(res, 200, { ok: true, ...result, ...state() });
		} catch (e) {
			if (!e.userError) log.error(`[MMM-Control] ${cmd}: ${e.stack || e}`);
			send(res, e.status || 400, { ok: false, error: e.userError ? e.message : "That didn't work." });
		}
	});
}

/** An error whose message is safe and useful to show on the phone. */
const userError = (message, status = 400) => Object.assign(new Error(message), { userError: true, status });

module.exports = { register, readJson, userError, hardenHeaders, PAGE_DIR, MAX_BODY };
