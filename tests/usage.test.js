// MMM-Usage: Claude cost estimate from logged token counts, period totals, limits (credit, budget, ElevenLabs),
// and the phone / voice commands that set the starting credit and open the table.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const { cost } = require(path.join(ROOT, "modules", "MMM-Usage", "lib", "pricing"));
const { Tracker } = require(path.join(ROOT, "modules", "MMM-Usage", "lib", "tracker"));
const { Controller } = require(path.join(ROOT, "modules", "MMM-Control", "lib", "controller"));
const settings = require(path.join(ROOT, "modules", "MMM-Control", "lib", "settings"));
const voice = require(path.join(ROOT, "modules", "MMM-Control", "lib", "voice"));
const mmConfig = require(path.join(ROOT, "config", "config.js"));
const quiet = { warn () {}, error () {}, log () {} };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "usage-test-"));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`);

test("pricing: list prices per token type, 1-hour cache writes, web searches; unknown models priced high", () => {
	near(cost("claude-sonnet-5-5", { input: 1e6, cached: 1e6, written: 1e6, output: 1e6, searches: 3 }), 2 + 0.1 + 2.5 + 10 + 0.03);
	near(cost("claude-sonnet-5-5", { written: 1e6, written_1h: 1e6 }), 4);
	near(cost("claude-opus-5-5", { input: 1e6, output: 1e6 }), 24);
	near(cost("some-new-model", { input: 1e6 }), 5);
	near(cost("claude-haiku-5-5", { input: -5, output: "x" }), 0);
});

const line = (at, claude, elevenlabs = { chars: 0, stt_seconds: 0 }) => JSON.stringify({ at, claude, elevenlabs });

test("tracker: totals by day / week / month / year / all time, read incrementally", () => {
	const dir = tmp(); const logFile = path.join(dir, "voice-usage.jsonl");
	fs.writeFileSync(logFile, [
		line("2025-12-30T10:00:00", { calls: 1, input: 1e6, cached: 0, written: 0, output: 0, searches: 0 }), // old format: configured model
		line("2026-12-01T09:00:00", { calls: 2, searches: 1, models: { "claude-sonnet-5-5": { calls: 1, output: 1e5, searches: 1 }, "claude-opus-5-5": { calls: 1, output: 1e5 } } }, { chars: 120, stt_seconds: 30 }),
		line("2026-12-07T09:00:00", { calls: 1, models: { "claude-sonnet-5-5": { calls: 1, input: 5e5 } } }),
		"not json",
		line("2026-12-12T08:00:00", { calls: 1, models: { "claude-sonnet-5-5": { calls: 1, input: 1e6 } } }, { chars: 40, stt_seconds: 6 })
	].join("\n") + "\n");
	const t = new Tracker({ logFile, keysFile: path.join(dir, "none"), now: () => new Date(2026, 11, 12, 13, 0).getTime() }); // Sat 12 Dec 2026
	t.readLog();
	const s = t.summary();
	const by = Object.fromEntries(s.periods.map((p) => [p.key, p]));
	near(by.day.cost, 2); near(by.week.cost, 3); // the week started Monday the 7th
	near(by.month.cost, 1 + 2 + 0.01 + 1 + 2); near(by.year.cost, by.month.cost); near(by.all.cost, by.month.cost + 2);
	assert.equal(by.month.calls, 4); assert.equal(by.all.searches, 1); assert.equal(by.month.chars, 160); assert.equal(by.day.stt, 6);
	assert.equal(s.top, null, "no limits known");
	fs.appendFileSync(logFile, line("2026-12-12T09:00:00", { calls: 1, models: { "claude-sonnet-5-5": { output: 1e5 } } }) + "\n");
	t.readLog();
	near(t.summary().periods[0].cost, 3);
});

test("tracker: limits — credit left since it was loaded, monthly budget, ElevenLabs credits; the closest one is on top", async () => {
	const dir = tmp(); const logFile = path.join(dir, "u.jsonl"); const keysFile = path.join(dir, "voice.env");
	fs.writeFileSync(logFile, [line("2026-12-01T09:00:00", { models: { "claude-sonnet-5-5": { input: 1e6 } } }), line("2026-12-10T09:00:00", { models: { "claude-sonnet-5-5": { input: 1e6 } } })].join("\n") + "\n");
	fs.writeFileSync(keysFile, "ANTHROPIC_API_KEY=sk-secret\nELEVENLABS_API_KEY='el-secret'\n");
	const seen = [];
	const fetch = async (url, opts) => { seen.push([url, opts.headers["xi-api-key"]]); return { ok: true, status: 200, json: async () => ({ character_count: 7000, character_limit: 10000, next_character_count_reset_unix: 1798000000 }) }; };
	const t = new Tracker({ logFile, keysFile, fetch, log: quiet, now: () => new Date(2026, 11, 12).getTime() });
	t.readLog(); await t.refreshVoice();
	assert.deepEqual(seen, [["https://api.elevenlabs.io/v1/user/subscription", "el-secret"]]);
	const s = t.summary({ balance: 10, since: "2026-12-05", budget: 5 });
	assert.deepEqual(s.limits.map((l) => [l.id, l.pct]), [["credit", 20], ["budget", 80], ["voice", 70]]);
	assert.equal(s.top.id, "budget");
	assert.deepEqual(s.limits.map((l) => l.when), ["of $10.00", "resets Jan 1", `resets ${new Date(1798000000 * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`]);
	assert.equal(s.limits[0].text, "about $8.00 left ($10.00 on Dec 5)");
	assert.ok(!JSON.stringify(s).includes("secret"), "keys never reach the screen or phone");
	await t.refreshVoice(); assert.equal(seen.length, 1, "at most every 15 minutes");
});

test("tracker: ElevenLabs key without plan access → a plain message, no limit; no key → no call", async () => {
	const dir = tmp(); const keysFile = path.join(dir, "voice.env");
	fs.writeFileSync(keysFile, "ELEVENLABS_API_KEY=k\n");
	const t = new Tracker({ logFile: path.join(dir, "none"), keysFile, log: quiet, fetch: async () => ({ ok: false, status: 401 }) });
	await t.refreshVoice();
	assert.match(t.summary().voiceError, /User read permission/);
	assert.equal(t.summary().limits.length, 0);
	let called = false;
	const none = new Tracker({ logFile: path.join(dir, "none"), keysFile: path.join(dir, "missing"), fetch: async () => { called = true; } });
	await none.refreshVoice();
	assert.equal(called, false);
});

test("tracker: with an Admin API key, the credit and budget use Anthropic's cost report (cents → dollars)", async () => {
	const dir = tmp(); const keysFile = path.join(dir, "voice.env");
	fs.writeFileSync(keysFile, "ANTHROPIC_ADMIN_KEY=sk-ant-admin01-x\n");
	const urls = [];
	const fetch = async (url, opts) => {
		urls.push(url); assert.equal(opts.headers["x-api-key"], "sk-ant-admin01-x"); assert.equal(opts.headers["anthropic-beta"], "analytics-usage-cost-2026-08-24");
		return { ok: true, status: 200, json: async () => ({ data: [{ cost: { currency: "USD", amount: "150.000000" } }] }) }; // $1.50 per request
	};
	const t = new Tracker({ logFile: path.join(dir, "none"), keysFile, fetch, log: quiet, now: () => Date.UTC(2026, 11, 12, 18) });
	await t.refreshActual({ since: "2026-12-09" });
	assert.equal(urls.length, 3);
	assert.ok(urls[2].includes("starting_at=2026-12-09T00:00:00Z"));
	const s = t.summary({ balance: 10, since: "2026-12-09", budget: 5 });
	assert.deepEqual(s.limits.map((l) => [l.id, l.pct]), [["credit", 15], ["budget", 30]]);
	assert.equal(s.estimated, false); assert.deepEqual(s.actual, { day: 1.5, month: 1.5 });
	assert.match(s.limits[0].text, /^\$8\.50 left/);
	assert.equal(t.summary({ balance: 10, since: "2026-12-01" }).estimated, true, "a new date waits for a fresh report");
	const bad = new Tracker({ logFile: path.join(dir, "none"), keysFile, log: quiet, fetch: async () => ({ ok: false, status: 403 }) });
	await bad.refreshActual({});
	assert.match(bad.summary().actualError, /refused/);
});

test("settings: usage amounts and date are validated", () => {
	assert.deepEqual(settings.sanitize({ usage: { balance: 10.005, since: "2026-12-09", budget: 5 } }).usage, { balance: 10.01, since: "2026-12-09", budget: 5 });
	assert.deepEqual(settings.sanitize({ usage: { balance: "10", since: "12/09/2026", budget: -1 } }).usage, { balance: null, since: null, budget: null });
});

test("controller + voice: set the credit and budget, open / close the table; absent without the module", async () => {
	const emitted = [];
	const c = new Controller({ config: { panelSeconds: 60, brightnessMin: 10 }, settingsFile: path.join(tmp(), "s.json"), log: quiet, fetchQuote: async () => ({}),
		usage: (u) => ({ limits: [], month: 0.42, seen: u }), emit: (n, p) => emitted.push([n, p]) });
	await c.commands().usage({ action: "set", balance: "$10".replace("$", ""), since: "2026-12-09", budget: "" });
	assert.deepEqual(c.settings.usage, { balance: 10, since: "2026-12-09", budget: null });
	assert.equal(c.state().usage.seen.balance, 10);
	assert.throws(() => c.commands().usage({ action: "set", balance: "ten" }), /amount/);
	assert.throws(() => c.commands().usage({ action: "set", since: "yesterday" }), /date/);
	assert.match(c.commands().usage({ action: "open" }).message, /60 s/);
	assert.deepEqual(emitted.filter(([n]) => n === "CONTROL_ACTION").map(([, p]) => p), [{ kind: "usage", action: "open", seconds: 60 }]);
	assert.ok(voice.tools(c).some((t) => t.name === "show_usage"));
	assert.equal((await voice.run(c, "show_usage", { show: false })).ok, true);
	const bare = new Controller({ config: { panelSeconds: 60, brightnessMin: 10 }, settingsFile: path.join(tmp(), "s.json"), log: quiet, fetchQuote: async () => ({}), emit () {} });
	assert.equal(bare.state().usage, null);
	assert.ok(!voice.tools(bare).some((t) => t.name === "show_usage"));
});

test("config: usage reading sits right after the temperature gauge in the top-left column", () => {
	const mods = mmConfig.modules;
	const i = mods.findIndex((m) => m.module === "MMM-Usage");
	assert.equal(mods[i - 1].module, "MMM-PiTemp");
	assert.equal(mods[i].position, "top_left");
});
