/* Mirror commands for the voice assistant (MMM-Voice). The same fixed allowlist as the phone page's tabs
 * (Screen, Info, Sound, Fun), each mapped onto the phone's own validated Controller commands: nothing else is
 * reachable. Claude picks a tool and its arguments from what was said; this file checks them again before use. */
"use strict";

const { EventEmitter } = require("node:events");
const { ANIMATIONS } = require("./controller");
const { SCENES } = require("./settings");

const KEY = Symbol.for("smart-mirror.voice.bus"); // MMM-Voice's helper asks, MMM-Control's helper answers
globalThis[KEY] = globalThis[KEY] || new EventEmitter().setMaxListeners(5);
const bus = globalThis[KEY];

const tool = (name, description, properties, required = Object.keys(properties)) => ({
	name, description, strict: true,
	input_schema: { type: "object", properties, required, additionalProperties: false }
});
const bool = (description) => ({ type: "boolean", description });

/** Tool definitions for Claude: only what this mirror actually has (teams, fantasy, sounds, animations). */
function tools (c) {
	const t = [
		tool("set_screen_power", "Turn the mirror's screen on or off.", { on: bool("true = on, false = off") }),
		tool("set_brightness", `Set screen brightness, ${c.config.brightnessMin}-100 percent. For relative requests use the current level from the mirror status: "a bit"/"a smidge" = about 10 points, "a lot" = about 25.`,
			{ percent: { type: "integer", description: "new brightness in percent" } }),
		tool("set_qr_code", "Show or hide a QR code: the remote code (opens the phone remote) or the guest Wi-Fi code.",
			{ which: { type: "string", enum: ["remote", "guest_wifi"] }, show: bool("true = show") }),
		tool("change_stocks", "Change the stock tickers shown on the mirror (up to 5). Use the ticker symbol, e.g. NVDA for Nvidia.",
			{ action: { type: "string", enum: ["add", "remove", "move_up", "move_down"] }, symbol: { type: "string", description: "ticker symbol" } }),
		tool("set_news", "Turn the news headlines on or off.", { on: bool("true = on") }),
		tool("hide_news_topic", "Hide (or stop hiding) news stories that mention a word or short phrase.",
			{ word: { type: "string" }, hide: bool("true = hide stories with it, false = stop hiding them") })
	];
	if (c.backdrop) {
		t.push(tool("set_background", "Show an animated scene behind everything on the mirror, or turn it off (plain black).",
			{ scene: { type: "string", enum: ["off", ...Object.keys(SCENES)], description: Object.entries(SCENES).map(([k, d]) => `${k} = ${d.label}`).join("; ") } }));
	}
	if (c.teams.length) {
		t.push(tool("show_team", "Expand a team's panel (next games, standings) on the mirror for a minute, or close it.",
			{ team: { type: "string", enum: c.teams.map((x) => x.name) }, show: bool("true = expand, false = close") }));
		const tables = c.teams.filter((x) => x.standings.length > 1);
		if (tables.length) {
			t.push(tool("set_standings_table", "Pick which standings table a team's panel shows.",
				{ team: { type: "string", enum: tables.map((x) => x.name) }, table: { type: "string", enum: [...new Set(tables.flatMap((x) => x.standings.map((s) => s.label)))] } }));
		}
	}
	if (c.fantasy) t.push(tool("show_fantasy", "Expand the fantasy basketball (NBA) matchup on the mirror for a minute, or close it. This is the only fantasy league on the mirror: there is no fantasy football. Use it for any request about \"fantasy\", \"my fantasy team\" or \"my matchup\".", { show: bool("true = expand, false = close") }));
	if (c.usage) t.push(tool("show_usage", "Expand the API usage table (Claude and ElevenLabs spend and credits, by day, week, month, year) on the mirror for a minute, or close it.", { show: bool("true = expand, false = close") }));
	if (c.volume) t.push(tool("set_volume", `Set the speaker volume, 0-100 percent. Relative requests: "a bit" = about 10 points from the current level.`, { percent: { type: "integer" } }));
	if (c.soundEvents.length) t.push(tool("set_game_sounds", "Turn the game and fantasy sound cues on or off.", { on: bool("true = on") }));
	if (c.wheelEnabled) {
		t.push(tool("show_sketch_wheel", "Bring up or put away the sketch wheel on the mirror: a prize wheel of every \"I Think You Should Leave\" (Tim Robinson) sketch. Showing it does not spin it.", { show: bool("true = bring it up, false = put it away") }));
		t.push(tool("spin_sketch_wheel", "Spin the \"I Think You Should Leave\" / Tim Robinson sketch wheel on the mirror (\"spin the wheel\", \"pick a sketch\"). Brings the wheel up if it isn't showing. Returns after it stops, with the sketch it landed on: announce that sketch in one short, excited sentence.", {}));
	}
	if (c.eggEnabled) {
		t.push(tool("play_animation", "Play one of the stick-figure animations on the mirror.",
			{ name: { type: "string", enum: ["random", ...ANIMATIONS.map((a) => a.name)], description: ANIMATIONS.map((a) => `${a.name} = ${a.label}`).join("; ") } }));
	}
	return t;
}

/** One line of the mirror's current state, so "a bit brighter" has a starting point. */
function status (c) {
	const s = c.state();
	const open = s.detail ? (s.detail.fantasy ? "fantasy basketball matchup" : (c.team(s.detail.team) || {}).name) : "none";
	const parts = [
		`brightness ${s.brightness}%`,
		s.sounds.volume === null ? null : `volume ${s.sounds.volume}%`,
		`stocks ${s.stock.list.map((x) => x.symbol).join(", ")}`,
		`news ${s.news.enabled ? "on" : "off"}${s.news.hide.length ? ` (hiding: ${s.news.hide.join(", ")})` : ""}`,
		c.soundEvents.length ? `game sounds ${s.sounds.enabled ? "on" : "off"}` : null,
		`expanded panel ${open}`,
		s.wheel ? `sketch wheel ${s.wheel.open ? "shown" : "hidden"}` : null,
		s.background ? `background ${s.background.scene || "off"}` : null,
		`remote QR ${s.qr ? "shown" : "hidden"}`,
		s.wifi.available ? `guest Wi-Fi QR ${s.wifi.visible ? "shown" : "hidden"}` : null
	];
	return parts.filter(Boolean).join("; ");
}

const teamKey = (c, name) => { const t = c.teams.find((x) => x.name === name); if (!t) throw new Error("I don't know that team."); return t; };
const clampInt = (v, lo, hi) => { if (!Number.isFinite(v)) throw new Error("That's not a number I can use."); return Math.min(hi, Math.max(lo, Math.round(v))); };

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs one tool call through the Controller. Returns {ok, message}: the message is what Claude confirms from. */
async function run (c, name, a = {}, wait = pause) {
	const cmd = c.commands();
	const say = (r, fallback) => ({ ok: true, message: (r && r.message) || fallback });
	switch (name) {
		case "set_screen_power": return say(await cmd.screen({ action: a.on ? "monitor_on" : "monitor_off" }), a.on ? "Screen on." : "Screen off.");
		case "set_brightness": {
			const v = clampInt(a.percent, c.config.brightnessMin, 100);
			await cmd.screen({ action: "brightness", value: v });
			return { ok: true, message: `Brightness is now ${v}%${v !== a.percent ? " (as far as it goes)" : ""}.` };
		}
		case "set_qr_code": return say(await cmd.screen({ action: a.which === "guest_wifi" ? "wifi" : "qr", value: a.show === true }), "Done.");
		case "change_stocks": {
			const action = { add: "add", remove: "remove", move_up: "up", move_down: "down" }[a.action];
			if (!action) throw new Error("Unknown stock change.");
			return say(await cmd.stocks({ action, symbol: a.symbol }), "Done.");
		}
		case "set_news": return say(await cmd.news({ enabled: a.on === true }), "Done.");
		case "hide_news_topic": {
			const hide = c.settings.news.hide.filter((w) => w.toLowerCase() !== String(a.word || "").toLowerCase());
			await cmd.news({ hide: a.hide ? [...hide, a.word] : hide });
			return { ok: true, message: a.hide ? `Hiding stories that mention "${a.word}".` : `No longer hiding "${a.word}".` };
		}
		case "show_team": {
			const t = teamKey(c, a.team);
			return say(await cmd.team(a.show ? { action: "open", team: t.key } : { action: "close" }), a.show ? `${t.name} expanded.` : "Closed.");
		}
		case "set_standings_table": {
			const t = teamKey(c, a.team);
			const i = t.standings.findIndex((s) => s.label === a.table);
			if (i < 0) throw new Error(`${t.name} has no ${a.table} table.`);
			await cmd.standings({ team: t.key, choice: i });
			return { ok: true, message: `${t.name} panel shows the ${a.table} table.` };
		}
		case "show_fantasy": return say(await cmd.fantasy({ action: a.show ? "open" : "close" }), a.show ? "Fantasy matchup expanded." : "Closed.");
		case "show_usage": return say(await cmd.usage({ action: a.show ? "open" : "close" }), a.show ? "Usage expanded." : "Closed.");
		case "set_volume": {
			const v = clampInt(a.percent, 0, 100);
			await cmd.volume({ value: v });
			return { ok: true, message: `Volume is now ${v}%.` };
		}
		case "set_game_sounds": return say(await cmd.sounds({ enabled: a.on === true }), "Done.");
		case "set_background": return say(await cmd.background({ scene: a.scene === "off" ? null : a.scene }), "Done.");
		case "show_sketch_wheel": return say(await cmd.wheel({ action: a.show ? "open" : "close" }), a.show ? "Sketch wheel up." : "Wheel put away.");
		case "spin_sketch_wheel": {
			const r = await cmd.wheel({ action: "spin" });
			await wait(r.landsInMs); // answer as it stops, so the result isn't announced over a turning wheel
			return { ok: true, message: `It landed on ${r.landed}.` };
		}
		case "play_animation": {
			if (a.name === "random") return say(await cmd.egg(), "Playing.");
			return say(await cmd.animation({ name: a.name }), "Playing.");
		}
		default: throw new Error("That isn't something I can do on the mirror.");
	}
}

/** Answer MMM-Voice over the in-process bus. Errors (bad ticker, nothing to close…) come back as plain messages. */
function serve (controller, log = console) {
	bus.removeAllListeners("catalog").removeAllListeners("command").removeAllListeners("status");
	bus.on("catalog", (reply) => reply(tools(controller)));
	bus.on("status", (reply) => reply(status(controller)));
	bus.on("command", (name, args, reply) => {
		run(controller, name, args && typeof args === "object" ? args : {})
			.then(reply, (e) => {
				if (!e.status) log.warn(`[MMM-Control] voice command ${name} failed: ${e.message}`);
				reply({ ok: false, message: e.message || "That didn't work." });
			});
	});
}

module.exports = { bus, tools, status, run, serve };
