// Deployment tests: shell helpers, display/start scripts (with stubbed wlr-randr/electron), dry-run installer,
// config-edit helpers, and lookup tools. Nothing here touches the real system.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "mirror-test-"));
const sh = (script, opts = {}) => spawnSync("bash", ["-c", script], { encoding: "utf8", ...opts });

/** Run a snippet with common.sh sourced. */
const withCommon = (snippet, env = {}) => sh(`set -euo pipefail; source "${ROOT}/scripts/lib/common.sh"; ${snippet}`, { env: { ...process.env, ...env } });

// ------------------------------------------------------------------ common.sh helpers
test("managed_block: inserts, is idempotent, replaces in place, keeps other content", () => {
	const d = tmp(); const f = path.join(d, "profile");
	fs.writeFileSync(f, "export A=1\nalias ll='ls -l'"); // no trailing newline on purpose
	const put = (text) => withCommon(`printf '%s\\n' '${text}' | managed_block "${f}" smart-mirror`);
	assert.equal(put("line one").status, 0);
	assert.equal(put("line one").status, 0);
	let s = fs.readFileSync(f, "utf8");
	assert.equal((s.match(/>>> smart-mirror >>>/g) || []).length, 1, "single block after two runs");
	assert.match(s, /export A=1\nalias ll='ls -l'\n# >>> smart-mirror >>>\nline one\n# <<< smart-mirror <<<\n$/);
	put("line two");
	s = fs.readFileSync(f, "utf8");
	assert.ok(s.includes("line two") && !s.includes("line one"));
	assert.ok(s.startsWith("export A=1"));
	// creates missing parent dirs/files
	const g = path.join(d, "nested", "dir", "autostart");
	assert.equal(withCommon(`echo hi | managed_block "${g}" smart-mirror`).status, 0);
	assert.ok(fs.readFileSync(g, "utf8").includes("hi"));
	fs.rmSync(d, { recursive: true });
});

test("cmdline_set: stays ONE line, idempotent, replaces only the same connector's video=", () => {
	const d = tmp(); const f = path.join(d, "cmdline.txt");
	fs.writeFileSync(f, "console=serial0,115200 root=PARTUUID=abcd-02 rootfstype=ext4 quiet video=HDMI-A-2:800x600@60\n");
	const set = (p) => assert.equal(withCommon(`cmdline_set "${f}" "${p}"`).status, 0);
	set("consoleblank=0"); set("consoleblank=0");
	set("video=HDMI-A-1:1920x1080@60e"); set("video=HDMI-A-1:1920x1080@60e");
	set("video=HDMI-A-1:1280x720@60e"); // changes mode for the same connector
	const raw = fs.readFileSync(f, "utf8");
	assert.equal(raw.trim().split("\n").length, 1, "must stay a single line");
	assert.ok(raw.endsWith("\n"));
	const toks = raw.trim().split(" ");
	assert.equal(toks.filter((t) => t === "consoleblank=0").length, 1);
	assert.deepEqual(toks.filter((t) => t.startsWith("video=")), ["video=HDMI-A-2:800x600@60", "video=HDMI-A-1:1280x720@60e"]);
	assert.ok(toks.includes("root=PARTUUID=abcd-02") && toks.includes("quiet"));
	fs.rmSync(d, { recursive: true });
});

test("env_set/env_get: upsert without duplicates, safe quoting, mode 600", () => {
	const d = tmp(); const f = path.join(d, ".env");
	assert.equal(withCommon(`env_set "${f}" MIRROR_ROTATION 90; env_set "${f}" FINNHUB_API_KEY 'ab"c d'; env_set "${f}" MIRROR_ROTATION 270`).status, 0);
	const s = fs.readFileSync(f, "utf8");
	assert.equal((s.match(/MIRROR_ROTATION/g) || []).length, 1);
	assert.equal(withCommon(`env_get "${f}" MIRROR_ROTATION`).stdout.trim(), "270");
	assert.equal(withCommon(`env_get "${f}" FINNHUB_API_KEY`).stdout.trim(), 'ab"c d');
	assert.equal(fs.statSync(f).mode & 0o777, 0o600);
	assert.equal(withCommon(`env_get "${path.join(d, "missing")}" X`).status, 0);
	// the node-side .env parser (used by MMM-Stock) reads what bash wrote
	const { parseEnv } = require(path.join(ROOT, "modules", "MMM-Stock", "lib", "env"));
	assert.equal(parseEnv(s).MIRROR_ROTATION, "270");
	fs.rmSync(d, { recursive: true });
});

test("ask: env override wins, non-interactive takes the default", () => {
	assert.equal(withCommon(`ask X "q" "dflt"; echo "$X"`).stdout.trim(), "dflt");
	assert.equal(withCommon(`ask X "q" "dflt"; echo "$X"`, { X: "preset" }).stdout.trim(), "preset");
});

// ------------------------------------------------------------------ apply-display.sh (stub wlr-randr)
function displayRig (envFile, { outputs = "HDMI-A-1 \"Samsung\" (HDMI-A-1)", extraEnv = {} } = {}) {
	const d = tmp();
	fs.mkdirSync(path.join(d, "scripts")); fs.mkdirSync(path.join(d, "bin")); fs.mkdirSync(path.join(d, "run"));
	fs.copyFileSync(path.join(ROOT, "scripts", "apply-display.sh"), path.join(d, "scripts", "apply-display.sh"));
	if (envFile !== null) fs.writeFileSync(path.join(d, ".env"), envFile);
	fs.writeFileSync(path.join(d, "run", "wayland-0"), ""); fs.writeFileSync(path.join(d, "run", "wayland-0.lock"), "");
	fs.writeFileSync(path.join(d, "bin", "wlr-randr"), `#!/usr/bin/env bash\nif [ $# -eq 0 ]; then printf '%s\\n  1920x1080 px\\n' '${outputs}'; else echo "$@" >> "${d}/calls"; fi\n`, { mode: 0o755 });
	const run = () => spawnSync("bash", [path.join(d, "scripts", "apply-display.sh")], {
		encoding: "utf8", env: { PATH: `${d}/bin:${process.env.PATH}`, XDG_RUNTIME_DIR: path.join(d, "run"), HOME: d, ...extraEnv }
	});
	const calls = () => (fs.existsSync(path.join(d, "calls")) ? fs.readFileSync(path.join(d, "calls"), "utf8").trim().split("\n") : []);
	return { d, run, calls };
}

test("apply-display: defaults to 90° on HDMI-A-1", () => {
	const r = displayRig(null);
	assert.equal(r.run().status, 0);
	assert.deepEqual(r.calls(), ["--output HDMI-A-1 --transform 90"]);
	fs.rmSync(r.d, { recursive: true });
});

test("apply-display: .env rotation/mode/output, normal for 0, falls back to first output, rejects junk", () => {
	let r = displayRig("MIRROR_ROTATION='270'\nMIRROR_MODE='1920x1080'\n");
	assert.equal(r.run().status, 0);
	assert.deepEqual(r.calls(), ["--output HDMI-A-1 --transform 270 --mode 1920x1080"]);
	r = displayRig("MIRROR_ROTATION=0\n"); r.run();
	assert.deepEqual(r.calls(), ["--output HDMI-A-1 --transform normal"]);
	r = displayRig("MIRROR_ROTATION=90\n", { outputs: "DSI-1 \"x\"" }); r.run();
	assert.deepEqual(r.calls(), ["--output DSI-1 --transform 90"]);
	r = displayRig("MIRROR_ROTATION=90\nMIRROR_OUTPUT=HDMI-A-2\n"); r.run();
	assert.deepEqual(r.calls(), ["--output HDMI-A-2 --transform 90"]);
	r = displayRig("MIRROR_ROTATION=45\n");
	const res = r.run();
	assert.equal(res.status, 2);
	assert.match(res.stderr, /must be 0, 90, 180 or 270/);
	assert.deepEqual(r.calls(), []);
});

test("apply-display: no Wayland socket → clear error", () => {
	const r = displayRig(null);
	fs.rmSync(path.join(r.d, "run", "wayland-0"));
	const res = r.run();
	assert.equal(res.status, 1);
	assert.match(res.stderr, /no Wayland socket/);
});

// ------------------------------------------------------------------ start-mirror.sh (stub electron)
function startRig (extraEnv = {}, envFile = null) {
	const d = tmp();
	fs.mkdirSync(path.join(d, "scripts")); fs.mkdirSync(path.join(d, "run")); fs.mkdirSync(path.join(d, "MM", "node_modules", ".bin"), { recursive: true });
	fs.copyFileSync(path.join(ROOT, "scripts", "start-mirror.sh"), path.join(d, "scripts", "start-mirror.sh"));
	if (envFile) fs.writeFileSync(path.join(d, ".env"), envFile);
	fs.writeFileSync(path.join(d, "MM", "node_modules", ".bin", "electron"), "#!/usr/bin/env bash\necho \"ARGS: $*\"\necho \"WAYLAND: $WAYLAND_DISPLAY\"\necho \"PWD: $PWD\"\n", { mode: 0o755 });
	const run = () => spawnSync("bash", [path.join(d, "scripts", "start-mirror.sh")], {
		encoding: "utf8", env: { PATH: process.env.PATH, HOME: d, XDG_RUNTIME_DIR: path.join(d, "run"), MM_DIR: path.join(d, "MM"), ...extraEnv }
	});
	return { d, run };
}

test("start-mirror: waits for the Wayland socket, then execs Electron with the wayland flag + extra flags", () => {
	const r = startRig({ WAIT_FOR_WAYLAND: "20" }, "ELECTRON_EXTRA_FLAGS='--disable-gpu'\n");
	fs.writeFileSync(path.join(r.d, "run", "wayland-1"), "");
	const res = r.run();
	assert.equal(res.status, 0, res.stderr);
	assert.match(res.stdout, /ARGS: js\/electron\.js --ozone-platform=wayland --disable-gpu/);
	assert.match(res.stdout, /WAYLAND: wayland-1/);
	assert.match(res.stdout, new RegExp(`PWD: .*${path.basename(r.d)}/MM`));
	fs.rmSync(r.d, { recursive: true });
});

test("start-mirror: gives up with a clear message (pm2 then restarts it) when there is no session", () => {
	const r = startRig({ WAIT_FOR_WAYLAND: "1" });
	const res = r.run();
	assert.equal(res.status, 1);
	assert.match(res.stderr, /no Wayland session/);
	fs.rmSync(r.d, { recursive: true });
});

// ------------------------------------------------------------------ installer / updater
test("install.sh --dry-run --yes completes, prints the plan, and changes nothing", () => {
	const home = tmp();
	const before = fs.existsSync(path.join(ROOT, ".env"));
	const res = spawnSync("bash", [path.join(ROOT, "install.sh"), "--dry-run", "--yes"], { encoding: "utf8", env: { ...process.env, HOME: home, MIRROR_HOSTNAME: "mirror-under-test" } });
	assert.equal(res.status, 0, res.stderr + res.stdout);
	for (const must of ["hostnamectl set-hostname", "apt-get install", "labwc", "wlr-randr", "wlopm", "pm2@", "setup-magicmirror.sh", "pm2 startOrRestart", "Install complete"]) {
		assert.ok(res.stdout.includes(must), `plan mentions ${must}`);
	}
	// Audio (tested on the Pi 2026-12-08): jack on, default by NAME, MAPPED volume, saved across power loss.
	for (const must of [" alsa-utils ", "sudo usermod -aG audio", "ensure dtparam=audio=on", "/etc/asound.conf: ALSA default = card Headphones (by name)",
		"sudo amixer -q -c Headphones -M sset PCM 55% unmute", "sudo alsactl store", "MIRROR_VOLUME=55"]) {
		assert.ok(res.stdout.includes(must), `plan mentions ${must}`);
	}
	assert.deepEqual(fs.readdirSync(home), [], "dry-run wrote nothing to HOME");
	assert.equal(fs.existsSync(path.join(ROOT, ".env")), before, "dry-run didn't create .env");
	fs.rmSync(home, { recursive: true });
});

test("install.sh: MIRROR_VOLUME is configurable and validated (0-100)", () => {
	const run = (v) => spawnSync("bash", [path.join(ROOT, "install.sh"), "--dry-run", "--yes"], { encoding: "utf8", env: { ...process.env, HOME: tmp(), MIRROR_VOLUME: v } });
	assert.match(run("70").stdout, /amixer -q -c Headphones -M sset PCM 70% unmute/);
	for (const bad of ["101", "-1", "loud", "5.5"]) {
		const r = run(bad);
		assert.notEqual(r.status, 0, bad);
		assert.match(r.stderr, /MIRROR_VOLUME must be a whole number from 0 to 100/);
	}
});

test("install.sh validates rotation and rejects unknown options", () => {
	const bad = spawnSync("bash", [path.join(ROOT, "install.sh"), "--dry-run", "--yes"], { encoding: "utf8", env: { ...process.env, HOME: tmp(), MIRROR_ROTATION: "45" } });
	assert.notEqual(bad.status, 0);
	assert.match(bad.stderr, /Rotation must be/);
	const opt = spawnSync("bash", [path.join(ROOT, "install.sh"), "--bogus"], { encoding: "utf8" });
	assert.notEqual(opt.status, 0);
});

/** A throwaway "origin" + clone with stubbed setup/pm2/MagicMirror so update.sh can run for real. */
function updateRig ({ checkPasses = true } = {}) {
	const d = tmp(); const origin = path.join(d, "origin"); const clone = path.join(d, "clone");
	const git = (cwd, cmd) => { const r = sh(`cd "${cwd}" && git -c user.email=t@t -c user.name=t ${cmd}`); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
	fs.mkdirSync(path.join(origin, "scripts", "lib"), { recursive: true });
	fs.copyFileSync(path.join(ROOT, "update.sh"), path.join(origin, "update.sh"));
	fs.copyFileSync(path.join(ROOT, "scripts", "lib", "common.sh"), path.join(origin, "scripts", "lib", "common.sh"));
	fs.writeFileSync(path.join(origin, "scripts", "setup-magicmirror.sh"), "#!/usr/bin/env bash\necho setup-ran >> \"$(dirname \"$0\")/../setup.log\"\n", { mode: 0o755 });
	fs.writeFileSync(path.join(origin, "scripts", "install-heat-guard.sh"), "#!/usr/bin/env bash\necho heat-ran >> \"$(dirname \"$0\")/../setup.log\"\n", { mode: 0o755 });
	fs.writeFileSync(path.join(origin, "config.txt"), "line1\nline2\nline3\n");
	fs.writeFileSync(path.join(origin, "other.txt"), "v1\n");
	fs.writeFileSync(path.join(origin, ".gitignore"), "setup.log\n.env\n");
	git(origin, "init -q -b main"); git(origin, "add -A"); git(origin, "commit -qm v1");
	sh(`git clone -q "${origin}" "${clone}"`);
	const mm = path.join(d, "MM"); fs.mkdirSync(path.join(mm, "js"), { recursive: true });
	fs.writeFileSync(path.join(mm, "js", "check_config.js"), checkPasses ? "process.exit(0)" : "process.exit(1)");
	const bin = path.join(d, "bin"); fs.mkdirSync(bin);
	fs.writeFileSync(path.join(bin, "pm2"), `#!/usr/bin/env bash\necho "$@" >> "${d}/pm2.log"\n`, { mode: 0o755 });
	const upstream = (file, text, msg) => { fs.writeFileSync(path.join(origin, file), text); git(origin, "add -A"); git(origin, `commit -qm ${msg}`); };
	const update = () => sh(`bash "${clone}/update.sh"`, { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, MM_DIR: mm, HOME: d } });
	return { d, clone, upstream, update, git, read: (f) => fs.readFileSync(path.join(clone, f), "utf8") };
}

test("update.sh: pulls, KEEPS local edits (auto-stash/re-apply), refreshes, restarts via pm2", () => {
	const r = updateRig();
	fs.writeFileSync(path.join(r.clone, "config.txt"), "line1\nMY EDIT\nline3\n");
	r.upstream("other.txt", "v2\n", "v2");
	const res = r.update();
	assert.equal(res.status, 0, res.stderr + res.stdout);
	assert.equal(r.read("other.txt"), "v2\n", "upstream change pulled");
	assert.match(r.read("config.txt"), /MY EDIT/, "local edit survived");
	assert.match(r.read("setup.log"), /setup-ran/, "setup-magicmirror.sh ran");
	assert.match(r.read("setup.log"), /heat-ran/, "overheat guard installed/refreshed");
	assert.match(fs.readFileSync(path.join(r.d, "pm2.log"), "utf8"), /startOrRestart ecosystem\.config\.js/);
	assert.equal(r.git(r.clone, "stash list"), "", "nothing left in the stash");
	fs.rmSync(r.d, { recursive: true });
});

test("update.sh: a local edit that conflicts with upstream → update still applies, edit kept in stash, clear warning", () => {
	const r = updateRig();
	fs.writeFileSync(path.join(r.clone, "config.txt"), "line1\nMY EDIT\nline3\n");
	r.upstream("config.txt", "line1\nUPSTREAM EDIT\nline3\n", "conflict");
	const res = r.update();
	assert.equal(res.status, 0, res.stderr);
	assert.match(res.stderr, /conflict with the update/);
	assert.match(r.read("config.txt"), /UPSTREAM EDIT/);
	assert.doesNotMatch(r.read("config.txt"), /<<<<<<<|MY EDIT/, "no conflict markers left in a file the mirror loads");
	assert.match(r.git(r.clone, "stash list"), /auto-stash/);
	fs.rmSync(r.d, { recursive: true });
});

test("update.sh: config check fails → rolled back to the previous commit, local edits restored, pm2 NOT restarted", () => {
	const r = updateRig({ checkPasses: false });
	const before = r.git(r.clone, "rev-parse HEAD");
	fs.writeFileSync(path.join(r.clone, "config.txt"), "line1\nMY EDIT\nline3\n");
	r.upstream("other.txt", "v2-bad\n", "bad");
	const res = r.update();
	assert.equal(res.status, 1);
	assert.match(res.stderr, /rolling back/);
	assert.equal(r.git(r.clone, "rev-parse HEAD"), before);
	assert.equal(r.read("other.txt"), "v1\n");
	assert.match(r.read("config.txt"), /MY EDIT/);
	assert.equal(fs.existsSync(path.join(r.d, "pm2.log")), false, "pm2 never touched");
	fs.rmSync(r.d, { recursive: true });
});

// ------------------------------------------------------------------ overheat guard
/** Run heat-guard.sh against fake temperature readings (millidegrees, one per read); poweroff is stubbed. */
function heatGuard (readings, env = {}) {
	const d = tmp(); const temp = path.join(d, "temp"); const queue = path.join(d, "queue");
	fs.writeFileSync(queue, readings.join("\n") + "\n");
	// Each read pops the next value: a tiny "sensor" that changes between the first check and the re-check.
	const sensor = path.join(d, "sensor.sh");
	fs.writeFileSync(sensor, `#!/usr/bin/env bash\nhead -1 "${queue}" > "${temp}"; sed -i 1d "${queue}"\n`, { mode: 0o755 });
	const res = sh(`"${sensor}"; cat > "${d}/sleep" <<'S'\n#!/usr/bin/env bash\n"${sensor}"\nS\nchmod +x "${d}/sleep"; PATH="${d}:$PATH" bash "${ROOT}/scripts/heat-guard.sh"`,
		{ env: { ...process.env, HEAT_TEMP_FILE: temp, HEAT_LOG: path.join(d, "heat.log"), HEAT_POWEROFF_CMD: `touch ${d}/POWEROFF`, ...env } });
	const out = { res, off: fs.existsSync(path.join(d, "POWEROFF")), log: fs.existsSync(path.join(d, "heat.log")) ? fs.readFileSync(path.join(d, "heat.log"), "utf8") : "" };
	fs.rmSync(d, { recursive: true });
	return out;
}

test("heat-guard: normal temperature → no log file, no shutdown", () => {
	const g = heatGuard([55000]);
	assert.equal(g.res.status, 0); assert.equal(g.off, false); assert.equal(g.log, "");
	assert.match(g.res.stdout, /55°C \(OK/);
});

test("heat-guard: hot but under the limit → warning logged, no shutdown", () => {
	const g = heatGuard([82300]);
	assert.equal(g.off, false); assert.match(g.log, /WARNING: CPU 82°C/);
});

test("heat-guard: over the limit twice → logs SHUTDOWN and powers off", () => {
	const g = heatGuard([86000, 87500]);
	assert.equal(g.off, true, g.res.stdout + g.res.stderr); assert.match(g.log, /SHUTDOWN: CPU still 87°C \(limit 85°C\)/);
});

test("heat-guard: one spike that cools on re-check → no shutdown; limit is configurable; unreadable sensor is ignored", () => {
	const spike = heatGuard([90000, 70000]);
	assert.equal(spike.off, false); assert.match(spike.log, /back to 70°C; no shutdown/);
	assert.equal(heatGuard([78000, 78000], { HEAT_LIMIT_C: "75", HEAT_WARN_C: "70" }).off, true);
	const junk = heatGuard(["garbage"]);
	assert.equal(junk.res.status, 0); assert.equal(junk.off, false); assert.match(junk.res.stdout, /Can't read/);
});

test("install-heat-guard: copies script + units, idempotent (nothing to do on a re-run)", () => {
	const d = tmp();
	const inst = () => sh(`bash "${ROOT}/scripts/install-heat-guard.sh"`, { env: { ...process.env, HEAT_GUARD_ROOT: d, SUDO: "" } });
	const first = inst();
	assert.equal(first.status, 0, first.stderr); assert.match(first.stdout, /installed\/updated/);
	assert.ok(fs.statSync(path.join(d, "usr/local/sbin/mirror-heat-guard")).mode & 0o100);
	const timer = fs.readFileSync(path.join(d, "etc/systemd/system/mirror-heat-guard.timer"), "utf8");
	assert.match(timer, /OnUnitActiveSec=5min/);
	assert.match(fs.readFileSync(path.join(d, "etc/systemd/system/mirror-heat-guard.service"), "utf8"), /HEAT_LIMIT_C=85/);
	const again = inst();
	assert.equal(again.status, 0); assert.doesNotMatch(again.stdout, /installed/);
	fs.rmSync(d, { recursive: true });
});

// ------------------------------------------------------------------ audio
test("config_txt_set: dtparam=audio=on appended under [all], replaces =off in place, idempotent", () => {
	const d = tmp(); const f = path.join(d, "config.txt");
	const set = () => assert.equal(withCommon(`config_txt_set "${f}" dtparam=audio=on`).status, 0);
	fs.writeFileSync(f, "# comment\ndtoverlay=vc4-kms-v3d\n[cm4]\notg_mode=1\n");
	set();
	assert.equal(fs.readFileSync(f, "utf8"), "# comment\ndtoverlay=vc4-kms-v3d\n[cm4]\notg_mode=1\n[all]\ndtparam=audio=on\n", "not inside [cm4]");
	set();
	assert.equal(fs.readFileSync(f, "utf8").match(/dtparam=audio=on/g).length, 1, "idempotent");
	fs.writeFileSync(f, "dtparam=i2c_arm=on\ndtparam=audio=off\n[all]\ngpu_mem=64");
	set();
	assert.equal(fs.readFileSync(f, "utf8"), "dtparam=i2c_arm=on\ndtparam=audio=on\n[all]\ngpu_mem=64\n", "off → on in place, other dtparams untouched");
	fs.writeFileSync(f, "[all]\ndtparam=audio=on\n");
	set();
	assert.equal(fs.readFileSync(f, "utf8"), "[all]\ndtparam=audio=on\n");
	fs.rmSync(d, { recursive: true });
});

test("asound.conf: the jack is the ALSA default by card NAME; a foreign file is backed up once", () => {
	const d = tmp(); const f = path.join(d, "asound.conf");
	fs.writeFileSync(f, "pcm.!default { type hw card 1 }\n");
	const write = () => assert.equal(sh(`set -euo pipefail; source "${ROOT}/scripts/lib/common.sh"; source "${ROOT}/scripts/lib/audio.sh"; SUDO= write_asound_conf "${f}"`).status, 0);
	write();
	const conf = fs.readFileSync(f, "utf8");
	assert.match(conf, /slave\.pcm "hw:CARD=Headphones,DEV=0"/);
	assert.match(conf, /ctl\.!default \{\s*type hw\s*card Headphones\s*\}/);
	assert.doesNotMatch(conf, /card [0-9]/, "never by number");
	assert.equal(fs.readFileSync(`${f}.mirror-backup`, "utf8"), "pcm.!default { type hw card 1 }\n");
	write();
	assert.equal(fs.readFileSync(`${f}.mirror-backup`, "utf8"), "pcm.!default { type hw card 1 }\n", "our own file is never backed up over the original");
	fs.rmSync(d, { recursive: true });
});

/** A copy of the repo's audio scripts with stubbed amixer / alsactl / sudo / speaker-test that log their arguments. */
function audioRig () {
	const d = tmp();
	fs.mkdirSync(path.join(d, "scripts", "lib"), { recursive: true });
	for (const f of ["scripts/set-volume.sh", "scripts/test-audio.sh", "scripts/lib/common.sh", "scripts/lib/audio.sh"]) fs.copyFileSync(path.join(ROOT, f), path.join(d, f));
	const bin = path.join(d, "bin"); fs.mkdirSync(bin);
	const stub = (name, body = "") => fs.writeFileSync(path.join(bin, name), `#!/usr/bin/env bash\necho "${name} $*" >> "${d}/calls.log"\n${body}\n`, { mode: 0o755 });
	stub("amixer", "echo '  Mono: Playback -1160 [55%] [-11.60dB] [on]'");
	stub("alsactl"); stub("speaker-test");
	fs.writeFileSync(path.join(bin, "sudo"), "#!/usr/bin/env bash\nexec \"$@\"\n", { mode: 0o755 });
	const run = (script, args = [], env = {}) => spawnSync("bash", [path.join(d, "scripts", script), ...args], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, ...env } });
	const calls = () => (fs.existsSync(path.join(d, "calls.log")) ? fs.readFileSync(path.join(d, "calls.log"), "utf8") : "");
	return { d, run, calls };
}

test("set-volume: 0-100 only; sets the MAPPED level, unmutes, stores it, remembers it in .env", () => {
	const r = audioRig();
	for (const bad of ["101", "-5", "abc", "5.5", "50%", "1000"]) {
		const res = r.run("set-volume.sh", [bad]);
		assert.notEqual(res.status, 0, bad);
		assert.match(res.stderr, /whole number from 0 to 100/);
	}
	assert.equal(r.calls(), "", "nothing touched for invalid input");
	const ok = r.run("set-volume.sh", ["070"]);
	assert.equal(ok.status, 0, ok.stderr);
	assert.match(r.calls(), /^amixer -q -c Headphones -M sset PCM 70% unmute$/m);
	assert.match(r.calls(), /^alsactl store$/m);
	assert.match(fs.readFileSync(path.join(r.d, ".env"), "utf8"), /^MIRROR_VOLUME='70'$/m);
	for (const edge of ["0", "100"]) assert.equal(r.run("set-volume.sh", [edge]).status, 0, edge);
	const asked = r.run("set-volume.sh", [], { VOLUME: "" }); // no number, not a terminal → the saved level
	assert.equal(asked.status, 0);
	assert.match(r.calls().trim().split("\n").filter((l) => l.includes("sset")).at(-1), /PCM 100% unmute/);
	fs.rmSync(r.d, { recursive: true });
});

test("test-audio: one 2-channel voice pass on plughw:CARD=Headphones,DEV=0, capped at 15 s", () => {
	const r = audioRig();
	const res = r.run("test-audio.sh");
	assert.equal(res.status, 0, res.stderr);
	assert.match(r.calls(), /^speaker-test -D plughw:CARD=Headphones,DEV=0 -c 2 -t wav -l 1$/m);
	assert.match(res.stdout, /Front Left/);
	assert.match(fs.readFileSync(path.join(ROOT, "scripts", "test-audio.sh"), "utf8"), /timeout 15 speaker-test/);
	fs.rmSync(r.d, { recursive: true });
});

// ------------------------------------------------------------------ config-edit helpers
test("set-ticker / set-location / set-station edit only the intended lines and keep config.js loadable", () => {
	const d = tmp(); const f = path.join(d, "config.js");
	fs.copyFileSync(path.join(ROOT, "config", "config.js"), f);
	const run = (snippet) => assert.equal(sh(`set -euo pipefail; export CONFIG_FILE="${f}"; source "${ROOT}/scripts/lib/edit-config.sh"; ${snippet}`).status, 0);
	run("cfg_set_ticker aapl brk-b; cfg_set_location 40.7128 -74.006 'New York'; cfg_set_station 8518750 'The Battery'");
	const cfg = require(f);
	delete require.cache[require.resolve(f)];
	const m = (n) => cfg.modules.find((x) => x.module === n);
	assert.deepEqual(m("MMM-Stock").config.symbols, ["AAPL", "BRK.B"]);
	assert.ok(!("symbol" in m("MMM-Stock").config), "the single symbol line became the list");
	assert.equal(m("MMM-Tides").config.station, "8518750");
	assert.equal(m("MMM-Tides").config.stationName, "The Battery");
	const wx = cfg.modules.filter((x) => x.module === "weather");
	assert.ok(wx.every((w) => w.config.lat === 40.7128 && w.config.lon === -74.006));
	// team names, which also use `name:`, are untouched
	assert.deepEqual(m("MMM-TeamSchedule").config.teams.map((t) => t.name), ["Man Utd", "Heat", "Canes", "Dolphins"]);
	assert.equal(sh(`export CONFIG_FILE="${f}"; source "${ROOT}/scripts/lib/edit-config.sh"; cfg_set_location abc 1 x`).status, 1);
	assert.equal(sh(`export CONFIG_FILE="${f}"; source "${ROOT}/scripts/lib/edit-config.sh"; cfg_set_station "1; rm -rf" x`).status, 1);
	fs.rmSync(d, { recursive: true });
});

test("nearest-station ranks real NOAA stations (Phase 0 data): 8722982 is nearest, 8722979 next", () => {
	const { rank } = require(path.join(ROOT, "scripts", "lib", "nearest-station.js"));
	const st = [
		{ id: "8722979", name: "Hollywood Beach", state: "FL", lat: "26.04", lng: "-80.115", type: "S" },
		{ id: "8722982", name: "Hollywood Beach, West Lake, south end", state: "FL", lat: "26.0333", lng: "-80.1233", type: "S" },
		{ id: "8723214", name: "Virginia Key", state: "FL", lat: "25.7314", lng: "-80.1618", type: "R" },
		{ id: "8722977", name: "Hollywood Beach, West Lake, north end", state: "FL", lat: "26.0433", lng: "-80.1267", type: "S" }
	];
	const r = rank(st, 26.007, -80.1219, 3);
	assert.deepEqual(r.map((s) => s.id), ["8722982", "8722979", "8722977"]);
	assert.ok(Math.abs(r[0].km - 2.93) < 0.05 && Math.abs(r[1].km - 3.73) < 0.05, "matches Phase 0 distances");
});

test("find-team turns ESPN search results into paste-ready config lines (soccer → league 'all')", () => {
	const { parse } = require(path.join(ROOT, "scripts", "lib", "find-team.js"));
	const found = parse(JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "fixtures", "espn", "search_manutd.json"), "utf8")));
	assert.equal(found[0].line, '{ name: "Manchester United", sport: "soccer", league: "all", id: "360", includeFriendlies: true },');
});

// ------------------------------------------------------------------ repo hygiene
test("scripts are executable with shebangs; pm2 app is wired to the wrapper", () => {
	for (const f of ["install.sh", "update.sh", ...fs.readdirSync(path.join(ROOT, "scripts")).filter((n) => n.endsWith(".sh")).map((n) => `scripts/${n}`)]) {
		const p = path.join(ROOT, f);
		assert.ok(fs.statSync(p).mode & 0o111, `${f} executable`);
		assert.match(fs.readFileSync(p, "utf8"), /^#!\/usr\/bin\/env bash/, `${f} shebang`);
	}
	const eco = require(path.join(ROOT, "ecosystem.config.js")).apps[0];
	assert.equal(eco.name, "magicmirror");
	assert.equal(eco.interpreter, "bash");
	assert.ok(fs.existsSync(path.join(ROOT, eco.script)));
});

test("versions are pinned (no 'latest'/'master') and .env stays out of git", () => {
	const v = fs.readFileSync(path.join(ROOT, "versions.env"), "utf8");
	assert.match(v, /^MM_VERSION=v\d+\.\d+\.\d+$/m);
	assert.match(v, /^REMOTE_CONTROL_VERSION=v\d+\.\d+\.\d+$/m);
	assert.match(v, /^PM2_VERSION=\d+\.\d+\.\d+$/m);
	assert.match(fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8"), /^\.env$/m);
});
