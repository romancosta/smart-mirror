/* HTTP routes for the phone page, mounted on MagicMirror's own Express app (so its LAN-only ipWhitelist applies).
 *   GET  /control              the page (static HTML/JS/CSS from ../page, never built from data)
 *   GET  /control/api/state    current settings + a CSRF token (creates the session cookie)
 *   POST /control/api/<cmd>    one validated command; JSON body ≤ 2 KB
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
	res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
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

const clientKey = (req) => String(req.ip || (req.socket && req.socket.remoteAddress) || "?");

/**
 * @param {object} app   Express app
 * @param {object} d     { security, loginLimiter, commandLimiter, commands: {name: async (body, ctx) => result}, state: (ctx) => object, log }
 */
function register (app, d) {
	const { security, loginLimiter, commandLimiter, commands, state, log } = d;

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
