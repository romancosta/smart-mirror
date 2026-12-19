// MMM-Control (phone page) + stock picker: settings validation, security (host/origin/CSRF/PIN/rate limits),
// command logic, the routes on a real Express app, QR/URL helpers, and MMM-Stock's ETF + live-ticker changes.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

const ROOT = path.join(__dirname, "..");
const CTL = path.join(ROOT, "modules", "MMM-Control");
const settings = require(path.join(CTL, "lib", "settings"));
const { Security, RateLimiter, loadSecret, parsePin, COOKIE } = require(path.join(CTL, "lib", "security"));
const { Controller, teamsFrom } = require(path.join(CTL, "lib", "controller"));
const routes = require(path.join(CTL, "lib", "routes"));
const net = require(path.join(CTL, "lib", "net"));
const { PhotoStore, isJpeg, MAX_BYTES: PHOTO_MAX, MAX_PHOTOS } = require(path.join(CTL, "lib", "photo"));
const { GreetingClips, greetingKey, wavSeconds, MAX_BYTES: GREETING_MAX } = require(path.join(CTL, "lib", "greeting"));
const src = require(path.join(ROOT, "modules", "MMM-Stock", "lib", "sources"));
const { StockStore } = require(path.join(ROOT, "modules", "MMM-Stock", "lib", "store"));
const mmConfig = require(path.join(ROOT, "config", "config.js"));

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "ctl-test-"));
const quiet = { warn () {}, error () {}, log () {} };
const FX = path.join(__dirname, "fixtures", "stock");
const fx = (n) => JSON.parse(fs.readFileSync(path.join(FX, n), "utf8"));
const SECRET = Buffer.alloc(32, 7);
const TEAMS = teamsFrom(mmConfig.modules.find((m) => m.module === "MMM-TeamSchedule").config.teams);
const CFG = { panelSeconds: 60, brightnessMin: 10, quoteChecksPerMinute: 10 };

// ------------------------------------------------------------------ settings file
test("settings: tickers are normalised and validated", () => {
	assert.equal(settings.normalizeSymbol(" aapl "), "AAPL");
	assert.equal(settings.normalizeSymbol("brk-b"), "BRK.B");
	assert.equal(settings.normalizeSymbol("spy"), "SPY");
	for (const bad of ["", "TOOLONG", "A B", "<script>", "../etc", "AAPL;rm", 42, null, ["AAPL"], "1ABC"]) assert.equal(settings.normalizeSymbol(bad), null, String(bad));
});

test("settings: sanitize keeps only known, valid fields (a tampered file can't smuggle anything in)", () => {
	const s = settings.sanitize({
		stock: { symbol: "aapl", name: "Apple\u0000 Inc.", assetClass: "evil", favorites: ["UNH", "unh", "bad sym", "SPY", "A", "B", "C", "D", "E", "F", "G"], extra: 1 },
		news: { enabled: "yes" }, standings: { 360: 1, "../x": 0, 14: 99, 15: 1.5 }, __proto__: { polluted: true }, code: "require('child_process')"
	});
	assert.deepEqual(s, { version: 1, stock: { list: [{ symbol: "AAPL", name: "Apple Inc.", assetClass: null }], favorites: ["UNH", "SPY", "A", "B", "C", "D", "E", "F"] }, news: { enabled: false, hide: [] }, sounds: { enabled: true, volume: null }, background: { scene: null, level: 50 }, photo: { slideshow: false, seconds: 15, current: null, keep: {} }, usage: { balance: null, since: null, budget: null }, standings: { 360: 1 } });
	assert.deepEqual(settings.sanitize({ background: { scene: "beach", level: 30 } }).background, { scene: "beach", level: 30 });
	assert.deepEqual(settings.sanitize({ background: { scene: "../x", level: 5 } }).background, { scene: null, level: 50 });
	assert.deepEqual(settings.sanitize({ background: { scene: "toString", level: 50.5 } }).background, { scene: null, level: 50 });
	assert.deepEqual(settings.sanitize({ sounds: { enabled: false, volume: 40 } }).sounds, { enabled: false, volume: 40 });
	assert.deepEqual(settings.sanitize({ sounds: { enabled: "no", play: "/etc/passwd", volume: 101 } }).sounds, { enabled: true, volume: null });
	assert.equal(settings.sanitize({ sounds: { volume: "55; reboot" } }).sounds.volume, null);
	assert.deepEqual(settings.sanitize("garbage"), settings.defaults());
});

test("settings: save is atomic and owner-only; load survives a corrupt file", () => {
	const f = path.join(tmp(), "data", "settings.json");
	settings.save({ stock: { list: [{ symbol: "SPY", assetClass: "etf" }], favorites: ["UNH"] }, news: { enabled: true } }, f);
	assert.equal(fs.statSync(f).mode & 0o777, 0o600);
	assert.equal(fs.statSync(path.dirname(f)).mode & 0o777, 0o700);
	assert.equal(settings.load(f).stock.list[0].symbol, "SPY");
	assert.deepEqual(fs.readdirSync(path.dirname(f)), ["settings.json"], "no temp files left behind");
	fs.writeFileSync(f, "{not json");
	assert.deepEqual(settings.load(f), settings.defaults());
});

// ------------------------------------------------------------------ security primitives
test("security: PIN must be 4-8 digits or empty", () => {
	assert.equal(parsePin(""), ""); assert.equal(parsePin(undefined), ""); assert.equal(parsePin(" 1234 "), "1234");
	for (const bad of ["123", "123456789", "abcd", "12 34"]) assert.throws(() => parsePin(bad));
});

test("security: secret is created once, 600, and reused", () => {
	const f = path.join(tmp(), "d", "secret");
	const a = loadSecret(f);
	assert.equal(a.length, 32);
	assert.equal(fs.statSync(f).mode & 0o777, 0o600);
	assert.ok(loadSecret(f).equals(a));
});

test("security: host check allows the mirror's names and IPs only (DNS-rebinding defence)", () => {
	const s = new Security({ secret: SECRET, hostname: "mirror" });
	const ok = (host) => s.hostOk({ headers: { host } });
	for (const h of ["mirror.local:8080", "MIRROR.LOCAL:8080", "192.168.1.50:8080", "10.41.0.1:8080", "localhost:8080", "mirror:8080", "[::1]:8080"]) assert.ok(ok(h), h);
	for (const h of ["evil.example:8080", "mirror.local.evil.example", "", "192.168.1.50.nip.io:8080"]) assert.ok(!ok(h), h);
	assert.ok(new Security({ secret: SECRET, hostname: "mirror", allowedHosts: ["Mirror.Home"] }).hostOk({ headers: { host: "mirror.home:8080" } }));
});

test("security: Origin must be this same host", () => {
	const s = new Security({ secret: SECRET });
	const ok = (origin, host = "mirror.local:8080") => s.originOk({ headers: { origin, host } });
	assert.ok(ok("http://mirror.local:8080"));
	assert.ok(!ok("http://evil.example"));
	assert.ok(!ok("http://mirror.local:9999"));
	assert.ok(!ok(undefined), "missing Origin is refused");
	assert.ok(!ok("null"));
	assert.ok(!ok("file://x"));
});

test("security: signed cookie can't be forged or altered; expiry honoured", () => {
	let t = 1e12;
	const s = new Security({ secret: SECRET, now: () => t });
	const sess = s.newSession();
	const cookie = s.cookie(sess);
	assert.match(cookie, /HttpOnly; SameSite=Strict/);
	const value = cookie.split(";")[0];
	assert.equal(s.session({ headers: { cookie: value } }).sid, sess.sid);
	const [name, token] = value.split("=");
	const [body, sig] = token.split(".");
	const forged = Buffer.from(JSON.stringify({ sid: "x", exp: 9e15, pin: "" })).toString("base64url");
	assert.equal(s.session({ headers: { cookie: `${name}=${forged}.${sig}` } }), null, "body swapped");
	assert.equal(s.session({ headers: { cookie: `${name}=${body}.AAAA` } }), null, "bad signature");
	assert.equal(new Security({ secret: Buffer.alloc(32, 9) }).session({ headers: { cookie: value } }), null, "other secret");
	t += 31 * 864e5;
	assert.equal(s.session({ headers: { cookie: value } }), null, "expired after 30 days");
});

test("security: with a PIN, only sessions logged in under the current PIN are authed", () => {
	const a = new Security({ secret: SECRET, pin: "2468" });
	assert.ok(a.pinRequired);
	assert.ok(a.pinOk("2468")); assert.ok(!a.pinOk("1357")); assert.ok(!a.pinOk(undefined));
	const loggedIn = a.cookie(a.newSession(true)).split(";")[0];
	const anon = a.cookie(a.newSession(false)).split(";")[0];
	assert.equal(a.session({ headers: { cookie: loggedIn } }).authed, true);
	assert.equal(a.session({ headers: { cookie: anon } }).authed, false);
	const b = new Security({ secret: SECRET, pin: "9999" });
	assert.equal(b.session({ headers: { cookie: loggedIn } }).authed, false, "changing the PIN logs phones out");
	assert.equal(new Security({ secret: SECRET }).session({ headers: { cookie: anon } }).authed, true, "no PIN = everyone on the LAN");
});

test("security: CSRF token is per session and checked in constant time", () => {
	const s = new Security({ secret: SECRET });
	const a = s.newSession(); const b = s.newSession();
	assert.ok(s.csrfOk({ headers: { "x-csrf-token": s.csrf(a) } }, a));
	assert.ok(!s.csrfOk({ headers: { "x-csrf-token": s.csrf(b) } }, a));
	assert.ok(!s.csrfOk({ headers: {} }, a));
});

test("rate limiter: window, per key, reset", () => {
	let t = 0;
	const r = new RateLimiter(3, 1000, () => t);
	assert.ok(r.hit("a") && r.hit("a") && r.hit("a"));
	assert.ok(!r.hit("a"));
	assert.ok(r.hit("b"));
	t = 1500;
	assert.ok(r.hit("a"));
	r.reset("a"); assert.equal(r.count("a"), 0);
});

// ------------------------------------------------------------------ controller
function controller (over = {}) {
	const emitted = [];
	const file = path.join(tmp(), "settings.json");
	const c = new Controller({
		config: CFG, defaultSymbols: ["UNH"], teams: TEAMS, settingsFile: file, log: quiet,
		fetchQuote: async ({ symbol }) => {
			if (symbol === "ZZZZQ") throw new Error("nasdaq: Symbol not exists.");
			return { symbol, name: `${symbol} Inc.`, price: 10, assetClass: symbol === "SPY" ? "etf" : "stocks" };
		},
		emit: (n, p) => emitted.push([n, p]),
		...over
	});
	return { c, emitted, file };
}

test("controller: first run favours the config ticker; state lists the 4 teams with their tables", () => {
	const { c } = controller();
	const s = c.state();
	assert.deepEqual(s.stock, { list: [{ symbol: "UNH", name: null }], favorites: ["UNH"], max: 5, isDefault: true });
	assert.deepEqual(s.teams.map((t) => t.name), ["Man Utd", "Heat", "Canes", "Dolphins"]);
	assert.deepEqual(s.teams[0].standings, ["Premier League", "Champions League"]);
	assert.equal(s.news.enabled, false, "news is off by default");
});

test("controller: background scene and strength are checked, saved and sent to the mirror", () => {
	assert.throws(() => controller().c.setBackground({ scene: "beach" }), /aren't set up/);
	const { c, emitted, file } = controller({ backdrop: true });
	assert.deepEqual(c.state().background.scenes.map((x) => x.name), ["beach", "mountains", "city", "aurora", "desert"]);
	assert.equal(c.setBackground({ scene: "city" }).message, "City background.");
	c.setBackground({ level: 35 });
	assert.deepEqual(settings.load(file).background, { scene: "city", level: 35 });
	assert.deepEqual(emitted.at(-1)[1].background, { scene: "city", level: 35 });
	for (const bad of [{ scene: "space" }, { scene: "__proto__" }, { level: 5 }, { level: 101 }, { level: "50" }, {}]) assert.throws(() => c.setBackground(bad), /Unknown background|Bad/);
	assert.equal(c.setBackground({ scene: null }).message, "Background off.");
	assert.equal(settings.load(file).background.scene, null);
});

test("controller: a stock is added only after a live quote; bad format never reaches the network", async () => {
	const calls = [];
	const { c, emitted, file } = controller({ fetchQuote: async (q) => { calls.push(q.symbol); if (q.symbol === "ZZZZQ") throw new Error("no"); return { name: "SPDR", assetClass: "etf" }; } });
	await assert.rejects(c.stocks({ action: "add", symbol: "<img>" }), /ticker like/);
	await assert.rejects(c.stocks({ action: "add", symbol: "ZZZZQ" }), /No quote found for ZZZZQ/);
	assert.deepEqual(calls, ["ZZZZQ"]);
	assert.equal(settings.load(file).stock.list, null, "nothing saved after a failed check");
	const r = await c.stocks({ action: "add", symbol: "spy" });
	assert.match(r.message, /SPY/);
	assert.deepEqual(settings.load(file).stock, { list: [{ symbol: "UNH", name: null, assetClass: null }, { symbol: "SPY", name: "SPDR", assetClass: "etf" }], favorites: ["UNH", "SPY"] });
	assert.equal(emitted.at(-1)[0], "CONTROL_SETTINGS");
	assert.deepEqual(emitted.at(-1)[1].stock.list.map((x) => x.symbol), ["UNH", "SPY"]);
	await assert.rejects(c.stocks({ action: "add", symbol: "SPY" }), /already/);
	await assert.rejects(c.stocks({ action: "wiggle", symbol: "SPY" }), /Bad value/);
});

test("controller: config tickers keep their asset class when the phone first saves the list", async () => {
	const { c, file } = controller({ defaultSymbols: [{ symbol: "SPY", assetClass: "etf" }, "UNH"] });
	await c.stocks({ action: "down", symbol: "SPY" });
	assert.deepEqual(settings.load(file).stock.list, [{ symbol: "UNH", name: null, assetClass: null }, { symbol: "SPY", name: null, assetClass: "etf" }]);
	assert.deepEqual(c.state().stock.favorites, ["SPY", "UNH"]);
});

test("controller: up to 5 stocks; reorder; remove; at least one stays", async () => {
	const { c } = controller();
	for (const s of ["AAPL", "MSFT", "IBM", "SPY"]) await c.stocks({ action: "add", symbol: s });
	const syms = () => c.state().stock.list.map((x) => x.symbol);
	assert.deepEqual(syms(), ["UNH", "AAPL", "MSFT", "IBM", "SPY"]);
	await assert.rejects(c.stocks({ action: "add", symbol: "NVDA" }), /up to 5/);
	await c.stocks({ action: "up", symbol: "SPY" });
	await c.stocks({ action: "down", symbol: "UNH" });
	await c.stocks({ action: "up", symbol: "AAPL" }); // already first: no-op
	assert.deepEqual(syms(), ["AAPL", "UNH", "MSFT", "SPY", "IBM"]);
	for (const s of ["AAPL", "UNH", "MSFT", "SPY"]) await c.stocks({ action: "remove", symbol: s });
	await assert.rejects(c.stocks({ action: "remove", symbol: "IBM" }), /at least one/);
	await assert.rejects(c.stocks({ action: "remove", symbol: "NVDA" }), /isn't on the mirror/);
	assert.deepEqual(syms(), ["IBM"]);
});

test("controller: quote checks are rate limited (the page can't be used to hammer Nasdaq)", async () => {
	const { c } = controller({ config: { ...CFG, quoteChecksPerMinute: 2 } });
	await c.stocks({ action: "add", symbol: "AAPL" }); await c.stocks({ action: "add", symbol: "MSFT" });
	await assert.rejects(c.stocks({ action: "add", symbol: "IBM" }), /Too many lookups/);
});

test("controller: added stocks become favorites (max 8); when full the oldest one not on the mirror makes room", async () => {
	const { c } = controller();
	const add = (s) => c.stocks({ action: "add", symbol: s });
	const rm = (s) => c.stocks({ action: "remove", symbol: s });
	for (const s of ["A", "B", "C", "D"]) await add(s);
	for (const s of ["A", "B", "C", "D"]) await rm(s);
	for (const s of ["E", "F", "G"]) await add(s);
	assert.deepEqual(c.state().stock.favorites, ["UNH", "A", "B", "C", "D", "E", "F", "G"]);
	await rm("E"); await add("H");
	assert.deepEqual(c.state().stock.favorites, ["UNH", "B", "C", "D", "E", "F", "G", "H"], "A dropped; UNH kept (on the mirror)");
});

test("settings: an older single-ticker file carries over as a one-item list", () => {
	assert.deepEqual(settings.sanitize({ stock: { symbol: "spy", name: "SPDR", assetClass: "etf" } }).stock.list, [{ symbol: "SPY", name: "SPDR", assetClass: "etf" }]);
	const many = settings.sanitize({ stock: { list: ["A", "B", "A", "C", "D", "E", "F"].map((symbol) => ({ symbol })).concat([{ symbol: "<x>" }]) } }).stock.list;
	assert.deepEqual(many.map((x) => x.symbol), ["A", "B", "C", "D", "E"], "deduped, max 5, invalid dropped");
});

test("controller: fantasy matchup panel opens/closes; one panel at a time; absent when fantasy isn't configured", () => {
	let t = 1000;
	const { c, emitted } = controller({ now: () => t, fantasy: true });
	assert.equal(c.state().fantasy, true);
	c.fantasyAction({ action: "open" });
	assert.deepEqual(emitted.at(-1), ["CONTROL_ACTION", { kind: "fantasy", action: "open", seconds: 60 }]);
	assert.deepEqual(c.state().detail, { fantasy: true });
	c.teamAction({ action: "close" });
	assert.deepEqual(c.state().detail, { fantasy: true }, "closing the team panel leaves the fantasy one");
	c.teamAction({ action: "open", team: "14" });
	assert.deepEqual(c.state().detail, { team: "14" }, "opening a team replaces it");
	c.fantasyAction({ action: "open" });
	c.fantasyAction({ action: "close" });
	assert.deepEqual(emitted.at(-1), ["CONTROL_ACTION", { kind: "fantasy", action: "close" }]);
	assert.equal(c.state().detail, null);
	c.fantasyAction({ action: "open" });
	t += 61 * 1000;
	assert.equal(c.state().detail, null, "expires with the panel timer");
	assert.throws(() => c.fantasyAction({ action: "explode" }));
	const none = controller().c;
	assert.equal(none.state().fantasy, false);
	assert.throws(() => none.fantasyAction({ action: "open" }), /isn't set up/);
});

test("controller: news toggle, team open/close, standings switch, screen actions", () => {
	let t = 1000;
	const { c, emitted } = controller({ now: () => t });
	c.setNews({ enabled: true });
	assert.equal(emitted.at(-1)[1].news.enabled, true);
	assert.throws(() => c.setNews({ enabled: "1" }));
	c.setNews({ hide: ["  Chuck   Schumer ", "BSO", "bso", "Café"] });
	assert.deepEqual(emitted.at(-1)[1].news.hide, ["Chuck Schumer", "BSO", "Café"], "trimmed, de-duplicated, sent to the mirror");
	assert.deepEqual(c.state().news, { enabled: true, hide: ["Chuck Schumer", "BSO", "Café"] });
	for (const bad of [["<b>x</b>"], ["a"], ["x".repeat(31)], ["/.*/"], [5], "Schumer", Array.from({ length: 21 }, (_, i) => `word${i}`)]) {
		assert.throws(() => c.setNews({ hide: bad }), undefined, JSON.stringify(bad));
	}
	assert.throws(() => c.setNews({ hide: [], enabled: false }), "one change at a time");
	assert.equal(c.state().news.hide.length, 3, "rejected lists changed nothing");
	assert.deepEqual(settings.sanitize({ news: { hide: ["ok word", "<script>", "ok WORD", 7] } }).news.hide, ["ok word"]);

	c.teamAction({ action: "open", team: "14" });
	assert.deepEqual(emitted.at(-1), ["CONTROL_ACTION", { kind: "team", action: "open", team: "14", standings: 0, seconds: 60 }]);
	assert.deepEqual(c.state().detail, { team: "14" });
	assert.throws(() => c.teamAction({ action: "open", team: "999" }), /Unknown team/);
	assert.throws(() => c.teamAction({ action: "explode", team: "14" }));

	c.teamAction({ action: "open", team: "360" });
	t += 20e3;
	c.setStandings({ team: "360", choice: 1 }); // switch the open panel live, keep its countdown
	assert.deepEqual(emitted.at(-1), ["CONTROL_ACTION", { kind: "team", action: "open", team: "360", standings: 1, keepTimer: true, seconds: 40 }]);
	assert.equal(c.state().teams[0].choice, 1);
	assert.throws(() => c.setStandings({ team: "14", choice: 1 }), /Unknown table/, "Heat has one table");
	t += 41e3;
	assert.equal(c.state().detail, null, "panel shown as closed once its time is up");
	c.teamAction({ action: "close" });
	assert.deepEqual(emitted.at(-1), ["CONTROL_ACTION", { kind: "team", action: "close" }]);

	c.screen({ action: "monitor_off" });
	assert.deepEqual(emitted.at(-1)[1], { kind: "remote", action: "MONITOROFF" });
	c.screen({ action: "brightness", value: 70 });
	assert.deepEqual(emitted.at(-1)[1], { kind: "remote", action: "BRIGHTNESS", value: 70 });
	for (const v of [5, 101, "50", 50.5]) assert.throws(() => c.screen({ action: "brightness", value: v }));
	assert.equal(c.state().qr, true, "QR on by default");
	c.screen({ action: "qr", value: false });
	assert.deepEqual(emitted.at(-1)[1], { kind: "qr", visible: false });
	assert.equal(c.state().qr, false);
	assert.throws(() => c.screen({ action: "qr" }), /Bad value/);
	assert.equal(controller().c.state().qr, true, "a restart (new controller) shows it again; nothing saved");
	assert.throws(() => c.screen({ action: "SHUTDOWN" }));
	for (const [, p] of emitted.filter(([n]) => n === "CONTROL_ACTION" && true)) {
		if (p.kind === "remote") assert.ok(["MONITORON", "MONITOROFF", "BRIGHTNESS"].includes(p.action), "only harmless Remote-Control actions");
	}
});

// ------------------------------------------------------------------ routes on a real Express app
async function server (t, { pin = "", ...over } = {}) {
	let express;
	try { express = require(path.join(ROOT, "MagicMirror", "node_modules", "express")); } catch { t.skip("run `npm run dev:setup` first"); return null; }
	const app = express();
	const photo = new PhotoStore(path.join(tmp(), "photos"));
	const played = [];
	const greetings = { lines: GREETING_LINES, clips: new GreetingClips(path.join(tmp(), "greetings")), play: (f) => played.push(f) };
	const { c, emitted } = controller({ ...over, photo, greetings });
	routes.register(app, {
		security: new Security({ secret: SECRET, pin, hostname: "mirror" }),
		loginLimiter: new RateLimiter(5, 15 * 60e3), commandLimiter: new RateLimiter(over.commandsPerMinute || 60, 60e3),
		commands: c.commands(), state: () => c.state(), log: quiet,
		photo: { read: (id) => photo.read(id), upload: (buf) => c.uploadPhoto(buf), maxBytes: PHOTO_MAX },
		greeting: { read: (k) => greetings.clips.read(k), upload: (k, buf) => c.uploadGreeting(k, buf), maxBytes: GREETING_MAX }
	});
	const srv = http.createServer(app);
	await new Promise((r) => srv.listen(0, "127.0.0.1", r));
	t.after(() => srv.close());
	const base = `http://127.0.0.1:${srv.address().port}`;
	let cookie = "";
	const call = async (p, { method = "GET", body, headers = {} } = {}) => {
		const res = await fetch(base + p, { method, body: body === undefined ? undefined : (typeof body === "string" ? body : JSON.stringify(body)), headers: { cookie, ...headers } });
		const sc = res.headers.get("set-cookie");
		if (sc) cookie = sc.split(";")[0];
		const text = await res.text();
		let json = null; try { json = JSON.parse(text); } catch { /* html */ }
		return { status: res.status, json, text, headers: res.headers };
	};
	const post = (cmd, body, csrf, headers = {}) => call(`/control/api/${cmd}`, { method: "POST", body, headers: { "content-type": "application/json", origin: base, "x-csrf-token": csrf, ...headers } });
	const upload = (body, csrf, headers = {}) => fetch(`${base}/control/api/photo`, { method: "POST", body, headers: { cookie, "content-type": "image/jpeg", origin: base, "x-csrf-token": csrf, ...headers } })
		.then(async (res) => ({ status: res.status, json: await res.json() }));
	const sendWav = (key, body, csrf, type = "audio/wav") => fetch(`${base}/control/api/greeting/${key}`, { method: "POST", body, headers: { cookie, "content-type": type, origin: base, "x-csrf-token": csrf } })
		.then(async (res) => ({ status: res.status, json: await res.json() }));
	return { base, call, post, upload, sendWav, controller: c, emitted, photo, greetings, played };
}

const GREETING_LINES = ["Hey, what's up?", "¿Qué bola, asere?"];
/** A WAV like the phone sends: 16-bit mono PCM at `rate`. */
function fakeWav (seconds = 1, { rate = 24000, channels = 1, bits = 16 } = {}) {
	const data = Math.round(seconds * rate) * channels * (bits / 8);
	const b = Buffer.alloc(44 + data);
	b.write("RIFF", 0, "ascii"); b.writeUInt32LE(36 + data, 4); b.write("WAVE", 8, "ascii");
	b.write("fmt ", 12, "ascii"); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(channels, 22);
	b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * channels * bits / 8, 28); b.writeUInt16LE(channels * bits / 8, 32); b.writeUInt16LE(bits, 34);
	b.write("data", 36, "ascii"); b.writeUInt32LE(data, 40);
	return b;
}

test("greeting recordings: only short 24 kHz mono 16-bit WAVs pass; key matches the voice's", () => {
	assert.equal(greetingKey("¿Qué bola, asere?"), "2ccc063cc36fbb04", "same as voice/tests/test_assistant.py");
	assert.equal(greetingKey("¿Que\u0301 bola, asere?"), greetingKey("¿Qué bola, asere?"), "accents typed either way");
	assert.equal(wavSeconds(fakeWav(1)), 1);
	assert.equal(wavSeconds(fakeWav(0.1)), null, "too short");
	assert.equal(wavSeconds(fakeWav(9)), null, "too long");
	assert.equal(wavSeconds(fakeWav(1, { rate: 48000 })), null);
	assert.equal(wavSeconds(fakeWav(1, { channels: 2 })), null);
	assert.equal(wavSeconds(fakeWav(1, { bits: 8 })), null);
	assert.equal(wavSeconds(fakeJpeg()), null);
	const g = new GreetingClips(tmp());
	assert.equal(g.file("../settings"), null);
	assert.throws(() => g.save(greetingKey("x"), fakeJpeg()), /WAV/);
});

test("routes: greeting recordings → saved, listed, served, played, removed; bad input refused", async (t) => {
	const s = await server(t);
	if (!s) return;
	const { json } = await s.call("/control/api/state");
	const [en, es] = json.greetings;
	assert.deepEqual(es, { text: "¿Qué bola, asere?", key: greetingKey("¿Qué bola, asere?"), recorded: false });
	assert.equal((await s.sendWav(es.key, fakeWav(1), "bad")).status, 403, "CSRF");
	assert.equal((await s.sendWav(es.key, fakeWav(1), json.csrf, "audio/mpeg")).status, 415);
	assert.equal((await s.sendWav(es.key, fakeWav(1, { rate: 44100 }), json.csrf)).status, 415);
	assert.equal((await s.sendWav("0000000000000000", fakeWav(1), json.csrf)).status, 404, "only configured lines");
	assert.equal((await s.sendWav(es.key, fakeWav(10), json.csrf)).status, 413);
	assert.equal((await s.post("greeting", { action: "play", key: es.key }, json.csrf)).status, 404, "nothing to play yet");
	const r = await s.sendWav(es.key, fakeWav(1.5), json.csrf);
	assert.equal(r.status, 200);
	assert.deepEqual(r.json.greetings.map((x) => x.recorded), [false, true]);
	const got = await s.call(`/control/api/greeting/${es.key}`);
	assert.equal(got.headers.get("content-type"), "audio/wav");
	assert.equal((await s.call(`/control/api/greeting/${en.key}`)).status, 404);
	assert.equal((await s.call("/control/api/greeting/..%2Fsettings")).status, 404);
	assert.equal((await s.post("greeting", { action: "play", key: es.key }, json.csrf)).status, 200);
	assert.deepEqual(s.played, [s.greetings.clips.file(es.key)]);
	assert.equal((await s.post("greeting", { action: "rm", key: es.key }, json.csrf)).status, 400);
	const rm = await s.post("greeting", { action: "remove", key: es.key }, json.csrf);
	assert.deepEqual(rm.json.greetings.map((x) => x.recorded), [false, false]);
	assert.equal(fs.existsSync(s.greetings.clips.file(es.key)), false, "file deleted");
});

const fakeJpeg = (n = 4096) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n - 6, 1), Buffer.from([0xff, 0xd9])]);

test("photo: only a complete JPEG of a sane size passes", () => {
	assert.equal(isJpeg(fakeJpeg()), true);
	assert.equal(isJpeg(Buffer.concat([fakeJpeg(), Buffer.alloc(8)])), true, "trailing padding is fine");
	assert.equal(isJpeg(fakeJpeg(100)), false, "too small");
	assert.equal(isJpeg(fakeJpeg(PHOTO_MAX + 10)), false, "too large");
	const png = Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), Buffer.alloc(4000)]);
	assert.equal(isJpeg(png), false);
	assert.equal(isJpeg(fakeJpeg().subarray(0, 3000)), false, "truncated");
	assert.equal(isJpeg(Buffer.from("<svg onload=alert(1)>".padEnd(2000))), false);
});

test("routes: photo uploads → saved, shown, served; bad files and cross-site refused; show/remove/slideshow", async (t) => {
	const s = await server(t); if (!s) return;
	const { json } = await s.call("/control/api/state");
	assert.deepEqual(json.photo, { ids: [], current: null, slideshow: false, seconds: 15, items: [], keepChoices: [1, 7, 30, 90, 365, 0], max: MAX_PHOTOS, range: [5, 120] });

	assert.equal((await s.upload(fakeJpeg(), json.csrf, { origin: "http://evil.example" })).status, 403);
	assert.equal((await s.upload(fakeJpeg(), "wrong")).status, 403);
	assert.equal((await s.upload(fakeJpeg(), json.csrf, { "content-type": "image/png" })).status, 415);
	assert.equal((await s.upload(Buffer.alloc(4096, 1), json.csrf)).status, 415, "not a JPEG");
	assert.equal((await s.upload(Buffer.alloc(PHOTO_MAX + 1, 1), json.csrf)).status, 413);
	assert.deepEqual(s.photo.list(), [], "nothing saved");

	const a = (await s.upload(fakeJpeg(), json.csrf)).json.photo.current;
	const r = await s.upload(fakeJpeg(5000), json.csrf);
	assert.equal(r.status, 200);
	const b = r.json.photo.current;
	assert.deepEqual(r.json.photo.ids, [a, b], "oldest first; the newest is on screen");
	assert.deepEqual(s.emitted.at(-1), ["CONTROL_PHOTO", { ids: [a, b], current: b, slideshow: false, seconds: 15 }]);

	assert.equal((await s.call(`/control/api/photo/${a}`)).headers.get("content-type"), "image/jpeg", "loopback (the mirror) may read");
	assert.equal((await s.call("/control/api/photo/..%2Fsettings")).status, 404);
	assert.equal((await s.call("/control/api/photo/0000000000000000")).status, 404);

	assert.equal((await s.post("photo", { action: "show", id: a }, json.csrf)).json.photo.current, a);
	assert.equal((await s.post("photo", { action: "show", id: "../../x" }, json.csrf)).status, 404);
	let p = (await s.post("photo", { action: "slideshow", value: true }, json.csrf)).json.photo;
	assert.equal(p.slideshow, true);
	p = (await s.post("photo", { action: "seconds", value: 30 }, json.csrf)).json.photo;
	assert.equal(p.seconds, 30);
	for (const v of [4, 121, 7.5, "30"]) assert.equal((await s.post("photo", { action: "seconds", value: v }, json.csrf)).status, 400, String(v));
	assert.deepEqual(s.controller.settings.photo, { slideshow: true, seconds: 30, current: a, keep: {} }, "saved");

	p = (await s.post("photo", { action: "remove", id: a }, json.csrf)).json.photo;
	assert.deepEqual(p.ids, [b]);
	assert.equal(p.current, b, "falls back to what's left");
	assert.equal(fs.existsSync(s.photo.file(a)), false, "file deleted");
	assert.equal((await s.post("photo", { action: "rm -rf" }, json.csrf)).status, 400);

	await s.upload(fakeJpeg(), json.csrf);
	const all = await s.post("photo", { action: "remove_all" }, json.csrf);
	assert.deepEqual(all.json.photo.ids, []);
	assert.deepEqual(s.photo.list(), [], "every file deleted");
});

test("photos: each has a keep time (30 days unless changed); past it, it is deleted", async (t) => {
	const s = await server(t); if (!s) return;
	const { json } = await s.call("/control/api/state");
	const id = (await s.upload(fakeJpeg(), json.csrf)).json.photo.current;
	const added = s.photo.added(id);
	assert.ok(Math.abs(added - Date.now()) < 5000, "the id carries the upload time");
	let p = s.controller.state().photo;
	assert.deepEqual(p.items, [{ id, keep: 30, expires: added + 30 * 864e5 }]);
	p = (await s.post("photo", { action: "keep", id, value: 0 }, json.csrf)).json.photo;
	assert.equal(p.items[0].expires, null, "forever");
	assert.deepEqual(s.controller.settings.photo.keep, { [id]: 0 });
	for (const v of [2, -1, "7", null]) assert.equal((await s.post("photo", { action: "keep", id, value: v }, json.csrf)).status, 400, String(v));
	await s.post("photo", { action: "keep", id, value: 7 }, json.csrf);

	s.controller.now = () => added + 6 * 864e5;
	s.controller.expirePhotos();
	assert.deepEqual(s.photo.list(), [id], "not yet");
	s.controller.now = () => added + 7 * 864e5 + 1;
	s.controller.expirePhotos();
	assert.deepEqual(s.photo.list(), [], "deleted after 7 days");
	assert.deepEqual(s.controller.settings.photo.keep, {}, "its setting is dropped too");
	assert.deepEqual(s.emitted.at(-1)[1].ids, [], "mirror told");
});

test("settings: photo fields are validated", () => {
	assert.deepEqual(settings.sanitize({ photo: { slideshow: "yes", seconds: 3, current: "../x", keep: { "../x": 7, "0123456789abcdef": 5 } } }).photo, { slideshow: false, seconds: 15, current: null, keep: {} });
	assert.deepEqual(settings.sanitize({ photo: { slideshow: true, seconds: 60, current: "0123456789abcdef", keep: { "0123456789abcdef": 0, "0123456789abcde0": 30 } } }).photo, { slideshow: true, seconds: 60, current: "0123456789abcdef", keep: { "0123456789abcdef": 0 } });
});

test("photo store: refuses past the limit", () => {
	const st = new PhotoStore(path.join(tmp(), "photos"));
	for (let i = 0; i < MAX_PHOTOS; i++) st.add(fakeJpeg());
	assert.equal(new Set(st.list()).size, MAX_PHOTOS);
	assert.throws(() => st.add(fakeJpeg()), (e) => e.status === 409);
	assert.equal(st.file("../x"), null);
});

test("routes: photo upload needs the PIN when one is set", async (t) => {
	const s = await server(t, { pin: "2468" }); if (!s) return;
	const { json } = await s.call("/control/api/state");
	assert.equal((await s.upload(fakeJpeg(), json.csrf)).status, 401, "no upload before the PIN");
});

test("routes: page is static, locked down by CSP, and contains no inline script or innerHTML", async (t) => {
	const s = await server(t); if (!s) return;
	const page = await s.call("/control");
	assert.equal(page.status, 200);
	assert.match(page.headers.get("content-security-policy"), /script-src 'self'/);
	assert.equal(page.headers.get("x-frame-options"), "DENY");
	assert.doesNotMatch(page.text, /<script>|\son\w+=/i, "no inline script/handlers");
	assert.equal((await s.call("/control/app.js")).status, 200);
	for (const f of ["page/app.js", "MMM-Control.js"]) {
		assert.doesNotMatch(fs.readFileSync(path.join(CTL, f), "utf8"), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/, f);
	}
});

test("routes: full flow without a PIN — state, CSRF, command, live result", async (t) => {
	const s = await server(t); if (!s) return;
	const st = await s.call("/control/api/state");
	assert.equal(st.json.authed, true);
	assert.match(st.headers.get("set-cookie"), new RegExp(`^${COOKIE}=.*HttpOnly; SameSite=Strict`));
	const r = await s.post("news", { enabled: true }, st.json.csrf);
	assert.equal(r.status, 200);
	assert.equal(r.json.news.enabled, true);
	assert.equal((await s.post("nope", {}, st.json.csrf)).status, 404);
	assert.equal((await s.post("__proto__", {}, st.json.csrf)).status, 404);
	assert.equal((await s.post("constructor", {}, st.json.csrf)).status, 404);
	const bad = await s.post("stocks", { action: "add", symbol: "$(reboot)" }, st.json.csrf);
	assert.equal(bad.status, 400);
	assert.match(bad.json.error, /ticker like/);
});

test("routes: cross-site, missing CSRF, wrong content type, oversize body, wrong Host are all refused", async (t) => {
	const s = await server(t); if (!s) return;
	const { json } = await s.call("/control/api/state");
	assert.equal((await s.post("news", { enabled: true }, json.csrf, { origin: "http://evil.example" })).status, 403);
	assert.equal((await s.post("news", { enabled: true }, "wrong")).status, 403);
	assert.equal((await s.post("news", { enabled: true }, json.csrf, { "content-type": "text/plain" })).status, 415);
	assert.equal((await s.post("news", { pad: "x".repeat(5000) }, json.csrf)).status, 413);
	assert.equal((await s.post("news", "[1,2]", json.csrf)).status, 400);
	// fetch() won't let a page set Host, but a DNS-rebinding page reaches us *by* a foreign name: simulate with raw http.
	const status = await new Promise((resolve, reject) => {
		const u = new URL(s.base);
		http.get({ hostname: u.hostname, port: u.port, path: "/control/api/state", headers: { host: "rebind.evil.example:8080" } }, (res) => { res.resume(); resolve(res.statusCode); }).on("error", reject);
	});
	assert.equal(status, 403);
	assert.equal(s.controller.state().news.enabled, false, "nothing changed");
});

test("routes: with a PIN — nothing works until login; wrong PINs lock out after 5", async (t) => {
	const s = await server(t, { pin: "2468" }); if (!s) return;
	let st = await s.call("/control/api/state");
	assert.deepEqual(Object.keys(st.json).sort(), ["authed", "csrf", "ok", "pinRequired"], "no settings leak before login");
	assert.equal((await s.post("news", { enabled: true }, st.json.csrf)).status, 401);
	for (let i = 0; i < 5; i++) assert.equal((await s.post("login", { pin: "0000" }, st.json.csrf)).status, 401);
	assert.equal((await s.post("login", { pin: "2468" }, st.json.csrf)).status, 429, "locked even with the right PIN");

	const s2 = await server(t, { pin: "2468" });
	st = await s2.call("/control/api/state");
	const ok = await s2.post("login", { pin: "2468" }, st.json.csrf);
	assert.equal(ok.status, 200);
	st = await s2.call("/control/api/state");
	assert.equal(st.json.authed, true);
	assert.equal((await s2.post("news", { enabled: true }, ok.json.csrf)).status, 200, "new session's CSRF token works");
});

test("routes: commands are rate limited per phone", async (t) => {
	const s = await server(t, { commandsPerMinute: 3 }); if (!s) return;
	const { json } = await s.call("/control/api/state");
	for (let i = 0; i < 3; i++) assert.equal((await s.post("news", { enabled: true }, json.csrf)).status, 200);
	assert.equal((await s.post("news", { enabled: true }, json.csrf)).status, 429);
});

// ------------------------------------------------------------------ URL + QR
test("net: picks the Wi-Fi LAN address; falls back to <host>.local; QR encodes the URL", () => {
	const ifaces = {
		lo: [{ family: "IPv4", address: "127.0.0.1", internal: true }],
		docker0: [{ family: "IPv4", address: "172.17.0.1", internal: false }],
		eth0: [{ family: "IPv4", address: "192.168.1.60", internal: false }],
		wlan0: [{ family: "IPv6", address: "fe80::1", internal: false }, { family: "IPv4", address: "192.168.1.50", internal: false }]
	};
	assert.equal(net.lanAddress(ifaces), "192.168.1.50");
	assert.equal(net.lanAddress({ eth0: [{ family: "IPv4", address: "8.8.8.8", internal: false }] }), null, "public addresses are never advertised");
	assert.deepEqual(net.controlUrls({ ifaces, port: 8080, hostname: "mirror" }), { url: "http://192.168.1.50:8080/control", label: "mirror.local:8080/control" });
	assert.equal(net.controlUrls({ ifaces: {}, hostname: "mirror" }).url, "http://mirror.local:8080/control");
	assert.equal(net.controlUrls({ publicUrl: "http://10.0.0.9:8080/control" }).url, "http://10.0.0.9:8080/control");
	const rows = net.qrRows("http://192.168.1.50:8080/control");
	assert.ok(rows.length >= 21 && rows.every((r) => r.length === rows.length && /^[01]+$/.test(r)));
});

// ------------------------------------------------------------------ MMM-Stock: ETFs + live ticker change
test("stock: Nasdaq ETF (real capture) — 'stocks' says Symbol not exists, the module retries as etf", async () => {
	const calls = [];
	const fetchImpl = async (url) => {
		calls.push(url);
		const body = /assetclass=etf/.test(url) ? fx("nasdaq_info_SPY_etf_2026-12-06.json") : fx("nasdaq_info_SPY_as_stocks_error_2026-12-06.json");
		return { ok: true, status: 200, json: async () => body };
	};
	const q = await src.fetchQuote({ symbol: "SPY", sources: ["nasdaq"] }, { fetchImpl });
	assert.equal(q.price, 728.14);
	assert.equal(q.change, -11.04);
	assert.equal(q.assetClass, "etf");
	assert.match(q.name, /SPDR S&P 500 ETF/);
	assert.equal(calls.length, 2);
	calls.length = 0;
	await src.fetchQuote({ symbol: "SPY", sources: ["nasdaq"], assetClass: "etf" }, { fetchImpl });
	assert.equal(calls.length, 1, "known ETF goes straight to the etf class");
	await assert.rejects(src.fetchQuote({ symbol: "ZZZZQ", sources: ["nasdaq"] }, { fetchImpl: async () => ({ ok: true, json: async () => fx("nasdaq_info_unknown_symbol.json") }) }), /Symbol not exists/);
});

test("stock store: changing ticker drops the old quote; an in-flight old answer is discarded; cache of another ticker ignored", async () => {
	const dir = tmp();
	const cacheFile = path.join(dir, "c.json");
	const cfg = { symbol: "UNH", name: "UNH", sources: ["nasdaq"], requestTimeout: 1000, intervals: { open: 60e3, pre: 120e3, after: 120e3, closed: 900e3 }, staleFactor: 3, staleMin: 300e3 };
	let release;
	const slow = async () => { await new Promise((r) => { release = r; }); return { ok: true, json: async () => fx("nasdaq_info_UNH_premarket_2026-11-30.json") }; };
	const s = new StockStore(cfg, { fetchImpl: slow, cacheFile, log: quiet });
	const p = s.refresh(new Date());
	await new Promise((r) => setImmediate(r));
	assert.equal(s.setSymbol({ symbol: "SPY", assetClass: "etf" }), true);
	release(); await p;
	assert.equal(s.state.quote, null, "UNH's late answer is not shown as SPY");
	assert.equal(s.view().symbol, "SPY");
	assert.equal(s.setSymbol({ symbol: "SPY" }), false, "no-op");
	assert.equal(s.setSymbol({ symbol: "rm -rf" }), false, "invalid ticker ignored");
	fs.writeFileSync(cacheFile, JSON.stringify({ quote: { symbol: "UNH", price: 1 }, lastSuccess: new Date().toISOString() }));
	assert.equal(new StockStore({ ...cfg, symbol: "SPY" }, { cacheFile, log: quiet }).state.quote, null);
	assert.equal(new StockStore(cfg, { cacheFile, log: quiet }).state.quote.price, 1);
});

// ------------------------------------------------------------------ config wiring
test("config: MMM-Control present (not in the reflection zone), RemoteGuard still before Remote-Control, teams shared", () => {
	const names = mmConfig.modules.map((m) => m.module);
	const ctl = mmConfig.modules.find((m) => m.module === "MMM-Control");
	assert.equal(ctl.position, "top_center", "small QR between the clock and the weather");
	for (const k of ["qrSeconds", "bootQrSeconds", "bootWindowMinutes"]) assert.ok(!(k in ctl.config), `no timed QR (${k})`);
	assert.ok(names.indexOf("MMM-RemoteGuard") < names.indexOf("MMM-Remote-Control"));
	const ts = mmConfig.modules.find((m) => m.module === "MMM-TeamSchedule").config.teams;
	assert.deepEqual(TEAMS.map((x) => x.key), ["360", "14", "2390", "15"]);
	assert.equal(ts[0].standings.length, 2, "Man Utd: Premier League + Champions League toggle");
	assert.match(fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8"), /^\/data\/$/m, "settings + secret never committed");
});

// ------------------------------------------------------------------ speaker volume (phone slider)
const { Volume, parseLevel } = require(path.join(__dirname, "..", "modules", "MMM-Control", "lib", "volume"));

/** execFile stand-in: records argv, answers sget like amixer on the Pi. */
function fakeAmixer (state = { level: 55 }, calls = []) {
	return (bin, args, opts, cb) => {
		calls.push([bin, ...args]);
		if (state.fail) return cb(Object.assign(new Error("amixer: Invalid card"), { code: 1 }));
		const i = args.indexOf("sset");
		if (i >= 0) state.level = Number(args[i + 2].replace("%", ""));
		cb(null, `Simple mixer control 'PCM',0\n  Mono: Playback -1160 [${state.level}%] [-11.60dB] [on]\n`);
	};
}

test("volume: amixer on the mapped scale, argv only (no shell), whole numbers 0-100 only", async () => {
	const calls = [];
	const v = new Volume({ execFile: fakeAmixer({ level: 55 }, calls) });
	assert.equal(await v.get(), 55);
	await v.set(70);
	assert.deepEqual(calls.at(-1), ["amixer", "-c", "Headphones", "-M", "-q", "sset", "PCM", "70%", "unmute"]);
	for (const bad of [-1, 101, 5.5, "50", "50; reboot", null]) await assert.rejects(v.set(bad));
	assert.throws(() => new Volume({ card: "Headphones; rm -rf /" }), /bad audio card/);
	assert.equal(parseLevel("no level here"), null);
	assert.equal(parseLevel("Front Left: Playback 40 [100%] [0.00dB] [on]"), 100);
});

test("controller: volume slider re-applies the saved level at start, saves changes, previews them, hides without a card", async () => {
	const amixer = { level: 55 }; const calls = []; const played = [];
	const opts = { volume: new Volume({ execFile: fakeAmixer(amixer, calls) }), soundEvents: ["tipoff"], testSound: async (e) => { played.push(e); return "queued"; } };
	const { c, file } = controller(opts);
	await c.initVolume();
	assert.equal(c.state().sounds.volume, 55, "nothing saved yet: shows the system level, doesn't change it");
	assert.ok(!calls.some((x) => x.includes("sset")));
	assert.match((await c.setVolume({ value: 40 })).message, /40%/);
	assert.equal(settings.load(file).sounds.volume, 40);
	assert.deepEqual(played, ["tipoff"]);
	for (const bad of [{ value: 120 }, { value: "40" }, { value: 4.5 }, {}]) await assert.rejects(c.setVolume(bad), /Bad volume/);
	await c.setVolume({ value: 0 });
	assert.equal(played.length, 1, "no preview at 0");

	amixer.level = 80; // e.g. a power cut restored the old level
	const again = controller({ ...opts, settingsFile: file });
	await again.c.initVolume();
	assert.equal(amixer.level, 0, "the phone's saved level is re-applied at start");

	const broken = controller({ volume: new Volume({ execFile: fakeAmixer({ fail: true }) }) }).c;
	await broken.initVolume();
	assert.equal(broken.state().sounds.volume, null);
	await assert.rejects(broken.setVolume({ value: 50 }), /isn't available/);
	assert.equal(controller().c.state().sounds.volume, null, "no card configured → no slider");
});

test("config: phone volume slider uses the Headphones card", () => {
	const ctl = mmConfig.modules.find((m) => m.module === "MMM-Control");
	assert.equal(ctl.config.audioCard, "Headphones");
	assert.equal(ctl.config.audioControl, "PCM");
});

test("controller: guest Wi-Fi QR — hidden by default, only offered when an image exists, toggles from the phone", () => {
	const none = controller();
	assert.deepEqual(none.c.state().wifi, { available: false, visible: false });
	assert.throws(() => none.c.screen({ action: "wifi", value: true }), /No Wi-Fi QR image/);
	const { c, emitted } = controller({ wifiQr: () => true });
	assert.deepEqual(c.state().wifi, { available: true, visible: false });
	c.screen({ action: "wifi", value: true });
	assert.deepEqual(emitted.at(-1)[1], { kind: "wifi", visible: true });
	assert.equal(c.state().wifi.visible, true);
	assert.throws(() => c.screen({ action: "wifi" }), /Bad value/);
	assert.equal(controller({ wifiQr: () => true }).c.state().wifi.visible, false, "off again after a restart");
});

test("page: every element app.js looks up exists, and the app shell has its tabs, animations and egg", () => {
	const html = fs.readFileSync(path.join(CTL, "page", "index.html"), "utf8");
	const js = fs.readFileSync(path.join(CTL, "page", "app.js"), "utf8");
	const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
	for (const [, id] of js.matchAll(/\$\("([^"]+)"\)/g)) assert.ok(ids.has(id), `#${id} missing from index.html`);
	for (const t of ["screen", "info", "sound", "fun"]) {
		assert.ok(ids.has(`tab-${t}`), `tab-${t} section`);
		assert.match(html, new RegExp(`data-tab="${t}"`), `${t} tab button`);
	}
	for (const id of ["anim-list", "egg", "wifi", "volume", "brightness", "news", "sounds"]) assert.ok(ids.has(id), id);
	assert.match(html, /viewport-fit=cover/, "safe-area insets");
});
