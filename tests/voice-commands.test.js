// Voice commands (MMM-Control/lib/voice.js): the tool allowlist Claude sees, the status line, and each tool mapped
// onto the phone page's validated Controller commands.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const { Controller, teamsFrom } = require(path.join(ROOT, "modules", "MMM-Control", "lib", "controller"));
const voice = require(path.join(ROOT, "modules", "MMM-Control", "lib", "voice"));
const mmConfig = require(path.join(ROOT, "config", "config.js"));
const TEAMS = teamsFrom(mmConfig.modules.find((m) => m.module === "MMM-TeamSchedule").config.teams);
const quiet = { warn () {}, error () {}, log () {} };

function controller (over = {}) {
	const emitted = [];
	const c = new Controller({
		config: { panelSeconds: 60, brightnessMin: 10, quoteChecksPerMinute: 10 }, defaultSymbols: ["UNH"], teams: TEAMS, fantasy: true,
		soundEvents: ["tipoff"], eggEnabled: true, backdrop: true, settingsFile: path.join(fs.mkdtempSync(path.join(os.tmpdir(), "voice-")), "s.json"), log: quiet,
		fetchQuote: async ({ symbol }) => { if (symbol === "ZZZZQ") throw new Error("no"); return { symbol, name: `${symbol} Corp`, assetClass: "stocks" }; },
		volume: { set: async () => {}, get: async () => 40 },
		emit: (n, p) => emitted.push([n, p]),
		...over
	});
	c.volumeLevel = 40;
	return { c, emitted };
}
const actions = (emitted) => emitted.filter(([n]) => n === "CONTROL_ACTION").map(([, p]) => p);

test("voice: tools are a fixed, strict allowlist built from what this mirror has", () => {
	const { c } = controller();
	const t = voice.tools(c);
	assert.deepEqual(t.map((x) => x.name), ["set_screen_power", "set_brightness", "set_qr_code", "change_stocks", "set_news", "hide_news_topic",
		"set_background", "show_team", "set_standings_table", "show_fantasy", "set_volume", "set_game_sounds", "play_animation"]);
	for (const x of t) {
		assert.equal(x.strict, true);
		assert.equal(x.input_schema.additionalProperties, false);
		assert.deepEqual(x.input_schema.required, Object.keys(x.input_schema.properties));
	}
	assert.deepEqual(t.find((x) => x.name === "show_team").input_schema.properties.team.enum, ["Man Utd", "Heat", "Canes", "Dolphins"]);
	const bare = controller({ backdrop: false, teams: [], fantasy: false, soundEvents: [], eggEnabled: false, volume: null }).c;
	assert.deepEqual(voice.tools(bare).map((x) => x.name), ["set_screen_power", "set_brightness", "set_qr_code", "change_stocks", "set_news", "hide_news_topic"]);
});

test("voice: status line gives the starting point for relative changes", async () => {
	const { c } = controller();
	await voice.run(c, "set_brightness", { percent: 70 });
	assert.match(voice.status(c), /^brightness 70%; volume 40%; stocks UNH; news off; game sounds on; expanded panel none; background off; remote QR shown$/);
});

test("voice: screen, brightness (clamped), QR", async () => {
	const { c, emitted } = controller();
	assert.deepEqual(await voice.run(c, "set_screen_power", { on: false }), { ok: true, message: "Screen off." });
	assert.equal((await voice.run(c, "set_brightness", { percent: 30 })).message, "Brightness is now 30%.");
	assert.equal((await voice.run(c, "set_brightness", { percent: 2 })).message, "Brightness is now 10% (as far as it goes).");
	await voice.run(c, "set_qr_code", { which: "remote", show: false });
	assert.deepEqual(actions(emitted), [
		{ kind: "remote", action: "MONITOROFF" }, { kind: "remote", action: "BRIGHTNESS", value: 30 },
		{ kind: "remote", action: "BRIGHTNESS", value: 10 }, { kind: "qr", visible: false }
	]);
	await assert.rejects(voice.run(c, "set_qr_code", { which: "guest_wifi", show: true }), /No Wi-Fi QR image/);
});

test("voice: stocks go through the phone's checks (live quote, limits)", async () => {
	const { c } = controller();
	assert.match((await voice.run(c, "change_stocks", { action: "add", symbol: "nvda" })).message, /Added NVDA/);
	await assert.rejects(voice.run(c, "change_stocks", { action: "add", symbol: "ZZZZQ" }), /No quote found/);
	await assert.rejects(voice.run(c, "change_stocks", { action: "add", symbol: "rm -rf" }), /ticker like/);
	await voice.run(c, "change_stocks", { action: "move_up", symbol: "NVDA" });
	assert.deepEqual(c.list().map((x) => x.symbol), ["NVDA", "UNH"]);
});

test("voice: expand / close the team and fantasy panels, pick a table", async () => {
	const { c, emitted } = controller();
	assert.equal((await voice.run(c, "show_fantasy", { show: true })).message, "Fantasy matchup on the mirror for 60 s.");
	assert.match((await voice.run(c, "show_team", { team: "Heat", show: true })).message, /Heat on the mirror/);
	await voice.run(c, "set_standings_table", { team: "Man Utd", table: "Champions League" });
	await assert.rejects(voice.run(c, "set_standings_table", { team: "Heat", table: "Champions League" }), /no Champions League table/);
	await assert.rejects(voice.run(c, "show_team", { team: "Lakers", show: true }), /don't know that team/);
	await voice.run(c, "show_team", { team: "Heat", show: false });
	assert.deepEqual(actions(emitted).map((a) => `${a.kind}:${a.action}`), ["fantasy:open", "team:open", "team:close"]);
});

test("voice: news, hidden topics, volume, sounds, animations; anything else is refused", async () => {
	const { c, emitted } = controller();
	await voice.run(c, "set_news", { on: true });
	await voice.run(c, "hide_news_topic", { word: "crypto", hide: true });
	assert.deepEqual(c.settings.news, { enabled: true, hide: ["crypto"] });
	await voice.run(c, "hide_news_topic", { word: "Crypto", hide: false });
	assert.deepEqual(c.settings.news.hide, []);
	assert.equal((await voice.run(c, "set_volume", { percent: 55 })).message, "Volume is now 55%.");
	await voice.run(c, "set_game_sounds", { on: false });
	assert.equal(c.settings.sounds.enabled, false);
	await voice.run(c, "play_animation", { name: "moonwalk" });
	await voice.run(c, "play_animation", { name: "random" });
	await assert.rejects(voice.run(c, "play_animation", { name: "../x" }), /Unknown animation/);
	assert.deepEqual(actions(emitted).filter((a) => a.kind === "egg"), [{ kind: "egg", act: "moonwalk" }, { kind: "egg" }]);
	assert.equal((await voice.run(c, "set_background", { scene: "aurora" })).message, "Northern lights background.");
	await voice.run(c, "set_background", { scene: "off" });
	assert.equal(c.settings.background.scene, null);
	await assert.rejects(voice.run(c, "run_shell", { cmd: "reboot" }), /isn't something I can do/);
});

test("voice: the bus answers catalog / status / command, errors become messages", async () => {
	const { c } = controller();
	voice.serve(c, quiet);
	const ask = (...a) => new Promise((resolve) => voice.bus.emit(...a, resolve));
	assert.equal((await ask("catalog")).length, 13);
	assert.match(await ask("status"), /^brightness 100%/);
	assert.deepEqual(await ask("command", "set_brightness", { percent: 40 }), { ok: true, message: "Brightness is now 40%." });
	assert.deepEqual(await ask("command", "show_team", { team: "Nope", show: true }), { ok: false, message: "I don't know that team." });
});
