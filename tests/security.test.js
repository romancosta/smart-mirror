// Security tests: the Remote-Control guard (unit + real Express), config order/whitelist, SSH helper, auto-updates.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const guard = require(path.join(ROOT, "modules", "MMM-RemoteGuard", "lib", "guard"));
const mmConfig = require(path.join(ROOT, "config", "config.js"));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "sec-test-"));

// Express mount semantics: inside app.use("/remote", fn), req.baseUrl = "/remote" and req.path = "/".
const req = (baseUrl, p, query = {}) => ({ baseUrl, path: p, query });

test("guard: dangerous Remote-Control actions are refused (config save/install/update/shutdown/reboot/command/delayed)", () => {
	for (const a of ["SAVE", "INSTALL", "UPDATE", "SHUTDOWN", "REBOOT", "COMMAND", "DELAYED", "STOP", "DEVTOOLS", "NOTIFICATION", "MINIMIZE", "BOGUS"]) {
		assert.equal(guard.isAllowed(req("/remote", "/", { action: a })), false, a);
	}
	assert.equal(guard.isAllowed(req("/post", "/", { data: "config" })), false, "POST /post rewrites config.js");
});

test("guard: harmless actions still work; tricks don't bypass it", () => {
	for (const a of ["SHOW", "HIDE", "TOGGLE", "MONITORON", "MONITOROFF", "MONITORSTATUS", "BRIGHTNESS", "REFRESH", "RESTART"]) {
		assert.equal(guard.isAllowed(req("/remote", "/", { action: a })), true, a);
	}
	assert.equal(guard.isAllowed(req("/remote", "/", { action: ["SHOW", "INSTALL"] })), false, "duplicate action params");
	assert.equal(guard.isAllowed(req("/remote", "/", {})), false, "no action");
	assert.equal(guard.isAllowed(req("/REMOTE", "/", { action: "INSTALL" })), false, "case");
	assert.equal(guard.isAllowed(req("/remote", "//", { action: "INSTALL" })), false, "trailing slashes");
	assert.equal(guard.isAllowed(req("", "/remote.html")), true, "the phone page itself loads");
	assert.equal(guard.isAllowed(req("", "/get", { data: "config" })), true, "read-only");
});

test("guard on a real Express app: blocked requests never reach the handler (this is the check that caught a path bug)", async (t) => {
	let express;
	try { express = require(path.join(ROOT, "MagicMirror", "node_modules", "express")); } catch { return t.skip("run `npm run dev:setup` first"); }
	const app = express(); let reached = 0;
	app.use(["/remote", "/post"], guard.middleware);
	app.get("/remote", (r, s) => { reached++; s.send("ok"); });
	app.post("/post", (r, s) => { reached++; s.send("ok"); });
	const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
	const base = `http://127.0.0.1:${server.address().port}`;
	const code = async (p, method = "GET") => (await fetch(base + p, { method })).status;
	try {
		for (const p of ["/remote?action=INSTALL&url=x", "/remote?action=SAVE", "/remote?action=SHUTDOWN", "/REMOTE?action=INSTALL", "/remote/?action=INSTALL", "/remote?action=SHOW&action=INSTALL"]) assert.equal(await code(p), 403, p);
		assert.equal(await code("/post?data=config", "POST"), 403);
		assert.equal(reached, 0, "no blocked request reached Remote-Control");
		assert.equal(await code("/remote?action=SHOW"), 200);
		assert.equal(reached, 1);
	} finally { server.close(); }
});

test("config: guard is listed BEFORE Remote-Control (helpers start in config order); LAN-only whitelist; hotspot password stays on", () => {
	const names = mmConfig.modules.map((m) => m.module);
	assert.ok(names.indexOf("MMM-RemoteGuard") >= 0 && names.indexOf("MMM-RemoteGuard") < names.indexOf("MMM-Remote-Control"));
	assert.ok(mmConfig.ipWhitelist.length > 0 && mmConfig.ipWhitelist.every((ip) => !/^(0\.0\.0\.0|::\/0|::)(\/|$)/.test(ip)), "never an open whitelist");
	assert.equal(mmConfig.modules.find((m) => m.module === "MMM-Remote-Control").config.secureEndpoints, true);
	assert.match(fs.readFileSync(path.join(ROOT, "scripts", "setup-wifi.sh"), "utf8"), /ap_password: \$PW/);
});

test("install.sh turns on automatic security updates", () => {
	const res = spawnSync("bash", [path.join(ROOT, "install.sh"), "--dry-run", "--yes"], { encoding: "utf8", env: { ...process.env, HOME: tmp(), MIRROR_HOSTNAME: "x-mirror" } });
	assert.equal(res.status, 0, res.stderr);
	assert.match(res.stdout, /unattended-upgrades/);
	assert.match(res.stdout, /unattended security upgrades/);
});

// ------------------------------------------------------------------ harden-ssh.sh
const hardenSh = (root, keys, args = ["--yes"]) => spawnSync("bash", [path.join(ROOT, "scripts", "harden-ssh.sh"), ...args], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: root, MIRROR_ROOT: root, AUTH_KEYS: keys } });

test("harden-ssh: refuses to lock you out without an authorized key", () => {
	const r = tmp(); const keys = path.join(r, "authorized_keys");
	let res = hardenSh(r, keys);
	assert.notEqual(res.status, 0);
	assert.match(res.stderr, /No SSH public key/);
	fs.writeFileSync(keys, "# just a comment\nnot a key\n");
	assert.notEqual(hardenSh(r, keys).status, 0);
	assert.ok(!fs.existsSync(path.join(r, "etc/ssh/sshd_config.d/99-mirror-hardening.conf")));
	fs.rmSync(r, { recursive: true });
});

test("harden-ssh: with a key present it writes key-only config (no passwords, no root login)", () => {
	const r = tmp(); const keys = path.join(r, "authorized_keys");
	fs.writeFileSync(keys, "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleKeyExampleKeyExampleKeyExampleKey123 me@pc\n");
	const res = hardenSh(r, keys);
	assert.equal(res.status, 0, res.stderr);
	const conf = fs.readFileSync(path.join(r, "etc/ssh/sshd_config.d/99-mirror-hardening.conf"), "utf8");
	for (const line of ["PasswordAuthentication no", "KbdInteractiveAuthentication no", "PermitRootLogin no"]) assert.ok(conf.includes(line), line);
	fs.rmSync(r, { recursive: true });
});
