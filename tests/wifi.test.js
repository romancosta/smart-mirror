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
	assert.match(res.stdout, /\[skip\] systemctl enable comitup\.service/);
	assert.match(res.stdout, /policy-rc\.d guard/);
	fs.rmSync(r, { recursive: true });
});

test("setup-wifi: idempotent — re-running keeps the hotspot password and changes nothing", () => {
	const r = fakeRoot();
	setup(r);
	const snap = () => ["etc/comitup.conf", "boot/firmware/cmdline.txt", "etc/NetworkManager/conf.d/99-mirror-wifi.conf", "etc/modprobe.d/mirror-cfg80211.conf"].map((p) => rd(r, p));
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
		assert.ok(!fs.existsSync(path.join(r, "etc/comitup.conf")) && !fs.existsSync(path.join(r, "usr/local/bin/comitup-callback")));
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
	for (const must of ["Wi-Fi country: US", "99-mirror-wifi.conf", "comitup", "comitup-callback", "mirror-cfg80211.conf"]) assert.ok(res.stdout.includes(must), must);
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
	for (const must of ["nmcli dev wifi connect", "nmcli -f IN-USE,SSID,SIGNAL", "wifi-status.sh", "iw dev wlan0 link", "iw dev wlan0 get power_save", "iw reg get", "mirror-setup-", "10.41.0.1", "nmcli connection delete"]) assert.ok(md.includes(must), `README mentions ${must}`);
	for (const f of ["scripts/wifi-status.sh", "scripts/setup-wifi.sh", "scripts/comitup-callback"]) assert.ok(fs.existsSync(path.join(ROOT, f)), f);
});

test("regression: MagicMirror's show/hide take (speed, callback, options); a missing callback throws in the browser", () => {
	const js = fs.readFileSync(path.join(ROOT, "modules", "MMM-WifiSetup", "MMM-WifiSetup.js"), "utf8");
	assert.match(js, /this\.show\(0, \(\) => \{\}, \{ lockString/);
	assert.match(js, /this\.hide\(0, \(\) => \{\}, \{ lockString/);
});
