// Sanity checks on config/config.js so a bad edit is caught before it reaches the Pi.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const config = require(path.join(__dirname, "..", "config", "config.js"));
const MIDDLE = new Set(["upper_third", "middle_center", "lower_third"]);
const VALID = new Set(["top_bar", "top_left", "top_center", "top_right", "upper_third", "middle_center",
	"lower_third", "bottom_left", "bottom_center", "bottom_right", "bottom_bar", "fullscreen_above", "fullscreen_below"]);

test("12-hour, imperial, LAN-listening", () => {
	assert.equal(config.timeFormat, 12);
	assert.equal(config.units, "imperial");
	assert.equal(config.address, "0.0.0.0");
	assert.ok(config.ipWhitelist.includes("127.0.0.1"));
	assert.ok(config.ipWhitelist.every((ip) => !/^(::ffff:)?0\.0\.0\.0/.test(ip)), "whitelist must not be open");
});

test("no module sits in the reflection zone and positions are valid", () => {
	for (const m of config.modules) {
		if (!m.position) continue;
		assert.ok(VALID.has(m.position), `${m.module}: invalid position ${m.position}`);
		if (m.module === "MMM-CenterNews") { assert.equal(m.position, "upper_third"); continue; } // the one allowed exception (off by default)
		assert.ok(!MIDDLE.has(m.position), `${m.module} is in the reflection zone (${m.position})`);
	}
});

test("weather uses NWS (no key) for current + 5-day forecast at the same coordinates", () => {
	const wx = config.modules.filter((m) => m.module === "weather");
	assert.deepEqual(wx.map((m) => m.config.type).sort(), ["current", "forecast"]);
	for (const m of wx) {
		assert.equal(m.config.weatherProvider, "weathergov");
		assert.ok(Math.abs(m.config.lat - 26.007) < 0.05 && Math.abs(m.config.lon + 80.1219) < 0.05);
	}
	assert.equal(wx.find((m) => m.config.type === "forecast").config.maxNumberOfDays, 5);
});

test("clock is pinned to America/New_York", () => {
	assert.equal(config.modules.find((m) => m.module === "clock").config.timezone, "America/New_York");
});

test("Remote-Control present, secured, no on-screen QR code", () => {
	const rc = config.modules.find((m) => m.module === "MMM-Remote-Control");
	assert.ok(rc);
	assert.equal(rc.config.secureEndpoints, true);
	assert.equal(rc.config.showQRCode, false);
	assert.equal(rc.position, undefined);
});

test("LAN whitelist really admits phones: evaluated with MagicMirror's own matching rules", (t) => {
	let ipaddr;
	try { ipaddr = require(path.join(__dirname, "..", "MagicMirror", "node_modules", "ipaddr.js")); } catch { return t.skip("run `npm run dev:setup` first"); }
	// Same logic as MagicMirror js/ip_access_control.js: client IP is normalised with ipaddr.process() (v4-mapped → v4).
	const allowed = (ip) => config.ipWhitelist.some((entry) => {
		try { // MM treats a throwing comparison (e.g. IPv6 client vs IPv4 range) as "no match"
			const addr = ipaddr.process(ip);
			if (entry.includes("/")) { const [r, p] = ipaddr.parseCIDR(entry); return addr.match(r, p); }
			return addr.toString() === ipaddr.process(entry).toString();
		} catch { return false; }
	});
	for (const ok of ["127.0.0.1", "::1", "::ffff:192.168.1.50", "::ffff:10.0.0.5", "::ffff:172.20.1.1", "192.168.0.2"]) assert.ok(allowed(ok), ok);
	for (const bad of ["8.8.8.8", "::ffff:172.32.0.1", "::ffff:11.0.0.1", "2001:db8::1"]) assert.ok(!allowed(bad), bad);
});

test("weather units are explicit imperial/°F on both blocks (not inherited), and the current temp shows °F", () => {
	const wx = config.modules.filter((m) => m.module === "weather");
	assert.equal(wx.length, 2);
	for (const m of wx) assert.deepEqual([m.config.units, m.config.tempUnits, m.config.windUnits], ["imperial", "imperial", "imperial"]);
	assert.equal(wx.find((m) => m.config.type === "current").config.degreeLabel, true);
});

test("forecast shows Today, then weekday names (no Tomorrow)", () => {
	const fc = config.modules.find((m) => m.module === "weather" && m.config.type === "forecast").config;
	assert.equal(fc.ignoreToday, false);
	assert.equal(fc.absoluteDates, true);
	assert.equal(fc.forecastDateFormat, "ddd");
	const css = require("node:fs").readFileSync(path.join(__dirname, "..", "config", "custom.css"), "utf8");
	assert.match(css, /weather-forecast-row:first-child \.day::after\s*\{[^}]*content:\s*"Today"/);
});
