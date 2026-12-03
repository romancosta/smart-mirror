// Wi-Fi tests: setup-wifi.sh (file output under a fake root, no system commands), comitup hook, banner module,
// wifi-status.sh (stubbed iw), and the docs/config wiring. Nothing touches the real system.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const SETUP = path.join(ROOT, "scripts", "setup-wifi.sh");
const HOOK = path.join(ROOT, "scripts", "comitup-callback");
const GUARD = path.join(ROOT, "scripts", "wifi-guard.sh");
const STATUS = path.join(ROOT, "scripts", "wifi-status.sh");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "wifi-test-"));
const state = require(path.join(ROOT, "modules", "MMM-WifiSetup", "lib", "state"));
const mmConfig = require(path.join(ROOT, "config", "config.js"));

function fakeRoot () {
	const r = tmp();
	fs.mkdirSync(path.join(r, "boot", "firmware"), { recursive: true });
	fs.writeFileSync(path.join(r, "boot", "firmware", "cmdline.txt"), "console=serial0,115200 root=PARTUUID=abcd-02 rootfstype=ext4 quiet\n");
	return r;
}
const setup = (r, args = [], env = {}) => spawnSync("bash", [SETUP, "--yes", ...args], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: r, MIRROR_ROOT: r, WIFI_HOTSPOT: "yes", ...env } });
const rd = (r, p) => fs.readFileSync(path.join(r, p), "utf8");
const mode = (r, p) => fs.statSync(path.join(r, p)).mode & 0o777;

// ------------------------------------------------------------------ setup-wifi.sh
test("setup-wifi: US regulatory domain (cmdline + modprobe), power saving off, hotspot config + hook", () => {
	const r = fakeRoot();
	const res = setup(r);
	assert.equal(res.status, 0, res.stderr + res.stdout);
	const cmd = rd(r, "boot/firmware/cmdline.txt");
	assert.equal(cmd.trim().split("\n").length, 1, "cmdline.txt stays one line");
	assert.equal(cmd.trim().split(" ").filter((t) => t === "cfg80211.ieee80211_regdom=US").length, 1);
	assert.ok(cmd.includes("root=PARTUUID=abcd-02") && cmd.includes("quiet"), "existing parameters preserved");
	assert.ok(fs.existsSync(path.join(r, "boot/firmware/cmdline.txt.mirror-backup")), "original cmdline backed up");
	assert.match(rd(r, "etc/modprobe.d/mirror-cfg80211.conf"), /^options cfg80211 ieee80211_regdom=US$/m);
	const nm = rd(r, "etc/NetworkManager/conf.d/99-mirror-wifi.conf");
	assert.match(nm, /^\[connection\]$/m);
	assert.match(nm, /^wifi\.powersave = 2$/m, "2 = disable power saving");
	const conf = rd(r, "etc/comitup.conf");
	assert.match(conf, /^ap_name: mirror-setup-<nnn>$/m);
	assert.match(conf, /^ap_password: [0-9a-f]{12}$/m, "random 12-hex password (WPA2 needs 8-63)");
	assert.match(conf, /^external_callback: \/usr\/local\/bin\/comitup-callback$/m);
	assert.equal(mode(r, "etc/comitup.conf"), 0o600, "the hotspot password isn't world-readable");
	assert.equal(mode(r, "usr/local/bin/comitup-callback"), 0o755);
	assert.equal(rd(r, "usr/local/bin/comitup-callback"), fs.readFileSync(HOOK, "utf8"));
	// system commands were skipped, and the SSH-safety guard is part of the plan
	assert.match(res.stdout, /\[skip\] iw reg set US/);
	assert.match(res.stdout, /\[skip\] rfkill unblock wifi/);
	assert.match(res.stdout, /\[skip\] systemctl disable comitup\.service/, "comitup is NOT enabled at boot (it would broadcast regardless of Ethernet)");
	assert.match(res.stdout, /\[skip\] systemctl enable --now mirror-wifi-guard\.service/);
	assert.doesNotMatch(res.stdout, /systemctl enable comitup/);
	assert.match(res.stdout, /policy-rc\.d guard/);
	// the guard + its unit are installed root-owned from the repo
	assert.equal(rd(r, "usr/local/sbin/mirror-wifi-guard"), fs.readFileSync(GUARD, "utf8"));
	assert.equal(mode(r, "usr/local/sbin/mirror-wifi-guard"), 0o755);
	const unit = rd(r, "etc/systemd/system/mirror-wifi-guard.service");
	assert.match(unit, /^ExecStart=\/usr\/local\/sbin\/mirror-wifi-guard$/m);
	assert.match(unit, /^Restart=always$/m);
	assert.match(unit, /^WantedBy=multi-user\.target$/m);
	fs.rmSync(r, { recursive: true });
});

test("setup-wifi: idempotent — re-running keeps the hotspot password and changes nothing", () => {
	const r = fakeRoot();
	setup(r);
	const snap = () => ["etc/comitup.conf", "boot/firmware/cmdline.txt", "etc/NetworkManager/conf.d/99-mirror-wifi.conf", "etc/modprobe.d/mirror-cfg80211.conf", "usr/local/sbin/mirror-wifi-guard", "etc/systemd/system/mirror-wifi-guard.service"].map((p) => rd(r, p));
	const first = snap();
	assert.equal(setup(r).status, 0);
	assert.deepEqual(snap(), first);
	fs.rmSync(r, { recursive: true });
});

test("setup-wifi: country is configurable and validated; replaces (not duplicates) the cmdline entry", () => {
	const r = fakeRoot();
	setup(r);
	assert.equal(setup(r, [], { WIFI_COUNTRY: "gb" }).status, 0);
	const toks = rd(r, "boot/firmware/cmdline.txt").trim().split(" ").filter((t) => t.startsWith("cfg80211.ieee80211_regdom="));
	assert.deepEqual(toks, ["cfg80211.ieee80211_regdom=GB"]);
	assert.match(rd(r, "etc/modprobe.d/mirror-cfg80211.conf"), /ieee80211_regdom=GB/);
	const bad = setup(r, [], { WIFI_COUNTRY: "USA" });
	assert.notEqual(bad.status, 0);
	assert.match(bad.stderr, /must be 2 letters/);
	fs.rmSync(r, { recursive: true });
});

test("setup-wifi: --no-hotspot / WIFI_HOTSPOT=no still sets country + power saving, installs no hotspot files", () => {
	for (const mode_ of [{ args: ["--no-hotspot"], env: {} }, { args: [], env: { WIFI_HOTSPOT: "no" } }]) {
		const r = fakeRoot();
		const res = setup(r, mode_.args, mode_.env);
		assert.equal(res.status, 0, res.stderr);
		assert.ok(fs.existsSync(path.join(r, "etc/NetworkManager/conf.d/99-mirror-wifi.conf")));
		assert.ok(rd(r, "boot/firmware/cmdline.txt").includes("ieee80211_regdom=US"));
		assert.ok(!fs.existsSync(path.join(r, "etc/comitup.conf")) && !fs.existsSync(path.join(r, "usr/local/bin/comitup-callback")) && !fs.existsSync(path.join(r, "usr/local/sbin/mirror-wifi-guard")));
		fs.rmSync(r, { recursive: true });
	}
});

test("setup-wifi --dry-run writes nothing and doesn't invent a password", () => {
	const r = fakeRoot();
	const res = setup(r, ["--dry-run"]);
	assert.equal(res.status, 0, res.stderr);
	assert.ok(!fs.existsSync(path.join(r, "etc")), "no files written");
	assert.equal(rd(r, "boot/firmware/cmdline.txt"), "console=serial0,115200 root=PARTUUID=abcd-02 rootfstype=ext4 quiet\n");
	assert.doesNotMatch(res.stdout, /password: [0-9a-f]{12}/);
	fs.rmSync(r, { recursive: true });
});

test("install.sh includes the Wi-Fi step (dry run) and asks nothing it can't default", () => {
	const home = tmp();
	const res = spawnSync("bash", [path.join(ROOT, "install.sh"), "--dry-run", "--yes"], { encoding: "utf8", env: { ...process.env, HOME: home, MIRROR_HOSTNAME: "mirror-under-test" } });
	assert.equal(res.status, 0, res.stderr + res.stdout);
	for (const must of ["Wi-Fi country: US", "99-mirror-wifi.conf", "comitup", "comitup-callback", "mirror-wifi-guard", "mirror-cfg80211.conf"]) assert.ok(res.stdout.includes(must), must);
	assert.deepEqual(fs.readdirSync(home), []);
	fs.rmSync(home, { recursive: true });
});

// ------------------------------------------------------------------ comitup state hook
function hookRig (conf = "ap_name: mirror-setup-<nnn>\nap_password: abc123def456\n", id = '{"id": "4827"}') {
	const r = tmp();
	fs.mkdirSync(path.join(r, "etc"), { recursive: true }); fs.mkdirSync(path.join(r, "var/lib/comitup"), { recursive: true });
	if (conf !== null) fs.writeFileSync(path.join(r, "etc/comitup.conf"), conf);
	if (id !== null) fs.writeFileSync(path.join(r, "var/lib/comitup/comitup.json"), id);
	const out = path.join(r, "run/smart-mirror/wifi.json");
	const fire = (s) => spawnSync("bash", [HOOK, s], { encoding: "utf8", env: { PATH: process.env.PATH, MIRROR_ROOT: r } });
	return { r, out, fire, read: () => JSON.parse(fs.readFileSync(out, "utf8")) };
}

test("hook: HOTSPOT publishes SSID (comitup's <nnn> = first 3 digits of its id), password and portal", () => {
	const h = hookRig();
	assert.equal(h.fire("HOTSPOT").status, 0);
	const j = h.read();
	assert.deepEqual([j.state, j.ssid, j.password, j.portal], ["HOTSPOT", "mirror-setup-482", "abc123def456", "http://10.41.0.1"]);
	assert.match(j.updated, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
	assert.equal(fs.statSync(h.out).mode & 0o777, 0o644, "readable by the MagicMirror user");
	fs.rmSync(h.r, { recursive: true });
});

test("hook: CONNECTING/CONNECTED publish the state but never the password; unknown states are ignored", () => {
	const h = hookRig();
	h.fire("HOTSPOT");
	for (const s of ["CONNECTING", "CONNECTED"]) {
		h.fire(s);
		const j = h.read();
		assert.deepEqual([j.state, j.ssid, j.password], [s, "", ""]);
	}
	const before = fs.readFileSync(h.out, "utf8");
	assert.equal(h.fire("BOGUS").status, 0);
	assert.equal(fs.readFileSync(h.out, "utf8"), before);
	assert.deepEqual(fs.readdirSync(path.dirname(h.out)), ["wifi.json"], "no temp files left behind");
	fs.rmSync(h.r, { recursive: true });
});

test("hook: defaults, <hostname> expansion and JSON escaping", () => {
	let h = hookRig(null);
	h.fire("HOTSPOT");
	assert.equal(h.read().ssid, "comitup-482", "comitup's default name when no conf");
	fs.rmSync(h.r, { recursive: true });
	h = hookRig("ap_name: <hostname>-setup\nap_password: pa\"ss\\word1\n");
	h.fire("HOTSPOT");
	const j = h.read();
	assert.equal(j.ssid, `${os.hostname()}-setup`);
	assert.equal(j.password, 'pa"ss\\word1', "quotes and backslashes survive the JSON round trip");
	fs.rmSync(h.r, { recursive: true });
});

// ------------------------------------------------------------------ banner module logic
test("banner: shown only for HOTSPOT, with SSID, password and portal", () => {
	const v = state.view(state.parseState(JSON.stringify({ state: "HOTSPOT", ssid: "mirror-setup-482", password: "abc123def456", portal: "http://10.41.0.1" })));
	assert.deepEqual(v, { active: true, title: "WI-FI SETUP", step1: "On your phone, join the Wi-Fi network  mirror-setup-482", password: "Password: abc123def456", step2: "Then open  10.41.0.1  and pick your network" });
	const hidden = state.view(state.parseState(JSON.stringify({ state: "HOTSPOT", ssid: "x", password: "pw12345678" })), { showPassword: false });
	assert.equal(hidden.password, null);
});

test("banner: invisible for CONNECTED/CONNECTING, garbage, or a missing file (comitup not installed)", () => {
	for (const s of ["CONNECTED", "CONNECTING"]) assert.equal(state.view(state.parseState(JSON.stringify({ state: s }))).active, false);
	for (const bad of ["", "not json", "{}", '{"state":"WHAT"}', "null"]) assert.equal(state.view(state.parseState(bad)).active, false, bad);
	assert.equal(state.view(state.readState("/definitely/not/here.json")).active, false);
});

test("end to end: the hook's file drives the banner", () => {
	const h = hookRig();
	h.fire("HOTSPOT");
	assert.equal(state.view(state.readState(h.out)).step1, "On your phone, join the Wi-Fi network  mirror-setup-482");
	h.fire("CONNECTED");
	assert.equal(state.view(state.readState(h.out)).active, false, "banner disappears once connected");
	fs.rmSync(h.r, { recursive: true });
});

// ------------------------------------------------------------------ wifi-status.sh
function statusRig (link) {
	const d = tmp(); const bin = path.join(d, "bin"); fs.mkdirSync(bin);
	fs.writeFileSync(path.join(bin, "iw"), `#!/usr/bin/env bash
case "$*" in
  "dev") printf 'phy#0\\n\\tInterface wlan0\\n' ;;
  "dev wlan0 link") cat <<'L'
${link}
L
;;
  "dev wlan0 get power_save") echo "Power save: off" ;;
  "reg get") printf 'global\\ncountry US: DFS-FCC\\n' ;;
esac
`, { mode: 0o755 });
	fs.writeFileSync(path.join(bin, "hostname"), "#!/usr/bin/env bash\necho 192.168.1.50\n", { mode: 0o755 });
	return { d, run: () => spawnSync("bash", [STATUS], { encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}` } }) };
}

test("wifi-status: shows network, signal with a rating, speed, power saving, country", () => {
	const r = statusRig("Connected to aa:bb:cc:dd:ee:ff (on wlan0)\n\tSSID: HomeNet\n\tfreq: 5180\n\tsignal: -58 dBm\n\ttx bitrate: 433.3 MBit/s");
	const res = r.run();
	assert.equal(res.status, 0, res.stderr);
	assert.match(res.stdout, /Network:\s+HomeNet/);
	assert.match(res.stdout, /Signal:\s+-58 dBm: very good/);
	assert.match(res.stdout, /Speed:\s+433\.3 MBit\/s/);
	assert.match(res.stdout, /Frequency:\s+5180 MHz/);
	assert.match(res.stdout, /Power saving:\s+off \(want: off\)/);
	assert.match(res.stdout, /Country:\s+US/);
	fs.rmSync(r.d, { recursive: true });
});

test("wifi-status: not connected, and the rating thresholds", () => {
	const r = statusRig("Not connected.");
	assert.match(r.run().stdout, /not connected/);
	fs.rmSync(r.d, { recursive: true });
	const out = spawnSync("bash", ["-c", `source "${STATUS}"; for s in -45 -50 -51 -60 -61 -67 -68 -70 -71 -80 -81; do echo "$s=$(rate_signal $s)"; done`], { encoding: "utf8" }).stdout.trim().split("\n");
	assert.deepEqual(out, ["-45=excellent", "-50=excellent", "-51=very good", "-60=very good", "-61=good (fine for streaming)", "-67=good (fine for streaming)", "-68=fair (may stutter)", "-70=fair (may stutter)", "-71=weak (expect dropouts)", "-80=weak (expect dropouts)", "-81=very weak"]);
});

// ------------------------------------------------------------------ config + docs
test("config: the setup banner is a top_bar module (invisible unless the hotspot is up)", () => {
	const m = mmConfig.modules.find((x) => x.module === "MMM-WifiSetup");
	assert.equal(m.position, "top_bar");
	assert.equal(m.config.stateFile, undefined, "uses the module default /run/smart-mirror/wifi.json, same path the hook writes");
	assert.match(fs.readFileSync(path.join(ROOT, "modules", "MMM-WifiSetup", "MMM-WifiSetup.js"), "utf8"), /stateFile: "\/run\/smart-mirror\/wifi\.json"/);
	assert.match(fs.readFileSync(HOOK, "utf8"), /\/run\/smart-mirror/);
});

test("README has the Wi-Fi section with the commands it promises, and the scripts it names exist", () => {
	const md = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
	assert.match(md, /Moving \/ changing Wi-Fi/);
	for (const must of ["only when there is no Ethernet", "journalctl -u mirror-wifi-guard", "nmcli dev wifi connect", "nmcli -f IN-USE,SSID,SIGNAL", "wifi-status.sh", "iw dev wlan0 link", "iw dev wlan0 get power_save", "iw reg get", "mirror-setup-", "10.41.0.1", "nmcli connection delete"]) assert.ok(md.includes(must), `README mentions ${must}`);
	for (const f of ["scripts/wifi-status.sh", "scripts/setup-wifi.sh", "scripts/comitup-callback"]) assert.ok(fs.existsSync(path.join(ROOT, f)), f);
});

test("regression: MagicMirror's show/hide take (speed, callback, options); a missing callback throws in the browser", () => {
	const js = fs.readFileSync(path.join(ROOT, "modules", "MMM-WifiSetup", "MMM-WifiSetup.js"), "utf8");
	assert.match(js, /this\.show\(0, \(\) => \{\}, \{ lockString/);
	assert.match(js, /this\.hide\(0, \(\) => \{\}, \{ lockString/);
});

// ------------------------------------------------------------------ the guard: hotspot only with NO Ethernet and NO Wi-Fi
const decide = (...a) => spawnSync("bash", ["-c", `source "${GUARD}"; decide ${a.join(" ")}`], { encoding: "utf8" }).stdout.trim();

test("guard rule table: Ethernet -> stop; Wi-Fi -> leave alone; neither -> start only after the grace period", () => {
	//                eth wifi comitup hotspot secs grace
	assert.equal(decide(1, 0, 1, 1, 999, 60), "stop", "Ethernet plugged in while the hotspot is up: take it down");
	assert.equal(decide(1, 0, 1, 0, 0, 60), "stop", "comitup running (even connected) with Ethernet: stop it so it can never raise a hotspot");
	assert.equal(decide(1, 1, 0, 0, 0, 60), "none", "Ethernet + Wi-Fi: nothing to do");
	assert.equal(decide(0, 1, 0, 0, 999, 60), "none", "Wi-Fi connected: no hotspot");
	assert.equal(decide(0, 0, 0, 0, 59, 60), "none", "still inside the grace period");
	assert.equal(decide(0, 0, 0, 0, 60, 60), "start", "no Ethernet, no Wi-Fi for the grace period: allow the hotspot");
	assert.equal(decide(0, 0, 1, 1, 999, 60), "none", "already running: leave it");
});

test("SAFETY INVARIANT: with Ethernet connected the guard can never choose 'start' (exhaustive over every input)", () => {
	const script = `source "${GUARD}"; for w in 0 1; do for c in 0 1; do for h in 0 1; do for s in 0 1 59 60 61 100000; do decide 1 $w $c $h $s 60; done; done; done; done | sort | uniq -c`;
	const out = spawnSync("bash", ["-c", script], { encoding: "utf8" }).stdout;
	assert.doesNotMatch(out, /start/);
	assert.match(out, /stop/);
	assert.match(out, /none/);
});

function guardRig (env) {
	const d = tmp(); const bin = path.join(d, "bin"); fs.mkdirSync(bin); fs.mkdirSync(path.join(d, "run"));
	const log = path.join(d, "calls.log");
	fs.writeFileSync(path.join(d, "run", "wifi.json"), '{"state":"HOTSPOT","ssid":"mirror-setup-482","password":"x","portal":"http://10.41.0.1"}');
	fs.writeFileSync(path.join(bin, "nmcli"), `#!/usr/bin/env bash
echo "nmcli $*" >> "${log}"
case "$*" in
  "-t -f TYPE,STATE device") printf 'wifi:%s\nethernet:%s\nloopback:unmanaged\n' "\${STUB_WIFI_DEV:-disconnected}" "\${STUB_ETH:-unavailable}" ;;
  "-t -f NAME,TYPE connection show --active") [ -n "\${STUB_CONNS:-}" ] && printf '%b\n' "$STUB_CONNS" ;;
esac
exit 0
`, { mode: 0o755 });
	fs.writeFileSync(path.join(bin, "systemctl"), `#!/usr/bin/env bash
echo "systemctl $*" >> "${log}"
[ "$1 $2" = "is-active --quiet" ] && [ "\${STUB_COMITUP:-0}" = "1" ] && exit 0
[ "$1" = "is-active" ] && exit 3
exit 0
`, { mode: 0o755 });
	fs.writeFileSync(path.join(bin, "nft"), `#!/usr/bin/env bash
echo "nft $*" >> "${log}"
`, { mode: 0o755 });
	const run = (extra = {}) => spawnSync("bash", [GUARD], { encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}`, GUARD_ONCE: "1", MIRROR_STATE_DIR: path.join(d, "run"), ...env, ...extra } });
	return { d, run, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8") : ""), banner: () => fs.existsSync(path.join(d, "run", "wifi.json")) };
}

test("guard: Ethernet plugged in while the hotspot is up -> comitup stopped, hotspot connection brought down, banner cleared", () => {
	const g = guardRig({});
	const res = g.run({ STUB_ETH: "connected", STUB_COMITUP: "1", STUB_CONNS: "mirror-setup-482:802-11-wireless" });
	assert.equal(res.status, 0, res.stderr);
	const c = g.calls();
	assert.match(c, /systemctl stop comitup\.service comitup-web\.service/);
	assert.match(c, /nmcli connection down id mirror-setup-482/);
	assert.match(c, /nft flush chain ip filter COMITUP-OUT/);
	assert.doesNotMatch(c, /systemctl start/);
	assert.equal(g.banner(), false, "on-screen banner removed with the hotspot");
	assert.match(res.stdout, /ethernet=1 .*comitup=1 hotspot=1 .*-> stop/);
	fs.rmSync(g.d, { recursive: true });
});

test("guard: Ethernet only (no Wi-Fi saved, comitup idle) -> nothing is started, ever", () => {
	const g = guardRig({});
	g.run({ STUB_ETH: "connected", GUARD_ASSUME_SECS: "100000" });
	assert.doesNotMatch(g.calls(), /systemctl start|nmcli connection down/);
	fs.rmSync(g.d, { recursive: true });
});

test("guard: Wi-Fi connected as a client -> no hotspot; an unplugged/dead Ethernet link doesn't count as Ethernet", () => {
	let g = guardRig({});
	g.run({ STUB_CONNS: "HomeNet:802-11-wireless", GUARD_ASSUME_SECS: "100000" });
	assert.doesNotMatch(g.calls(), /systemctl start/);
	fs.rmSync(g.d, { recursive: true });
	g = guardRig({});
	g.run({ STUB_ETH: "unavailable", GUARD_ASSUME_SECS: "100000" });
	assert.match(g.calls(), /systemctl start comitup\.service/, "cable not connected = no Ethernet = hotspot allowed after grace");
	fs.rmSync(g.d, { recursive: true });
});

test("guard: nothing connected -> waits out the grace period, then starts comitup", () => {
	let g = guardRig({});
	g.run({ GUARD_ASSUME_SECS: "30" });
	assert.doesNotMatch(g.calls(), /systemctl start/);
	fs.rmSync(g.d, { recursive: true });
	g = guardRig({});
	const res = g.run({ GUARD_ASSUME_SECS: "60" });
	assert.match(g.calls(), /systemctl start comitup\.service/);
	assert.match(res.stdout, /-> start/);
	fs.rmSync(g.d, { recursive: true });
});

test("guard: our own hotspot connection is not mistaken for a Wi-Fi client; names with colons parse", () => {
	let g = guardRig({});
	g.run({ STUB_CONNS: "mirror-setup-482:802-11-wireless", GUARD_ASSUME_SECS: "100000" });
	assert.match(g.calls(), /systemctl start comitup\.service/, "only the hotspot is up, comitup isn't running: not 'connected'");
	fs.rmSync(g.d, { recursive: true });
	g = guardRig({});
	g.run({ STUB_CONNS: "Cafe\\:Guest:802-11-wireless", GUARD_ASSUME_SECS: "100000" });
	assert.doesNotMatch(g.calls(), /systemctl start/, "a Wi-Fi network named 'Cafe:Guest' counts as connected");
	fs.rmSync(g.d, { recursive: true });
});

test("guard unit and docs: comitup stays disabled at boot; README states the rule", () => {
	const setup = fs.readFileSync(SETUP, "utf8");
	assert.match(setup, /systemctl disable comitup\.service/);
	assert.doesNotMatch(setup, /systemctl enable comitup/);
	assert.match(fs.readFileSync(path.join(ROOT, "scripts", "mirror-wifi-guard.service"), "utf8"), /GUARD_GRACE=60/);
});
