/* Sound cues: listens for game / fantasy snapshots from the other helpers (lib/bus.js), works out what changed
 * (lib/detect.js) and plays the matching sound on the mirror speakers (lib/player.js). */
const NodeHelper = require("node_helper");
const Log = require("logger");
const bus = require("./lib/bus");
const DEFAULTS = require("./lib/defaults");
const { gameEvents, fantasyEvents, mostImportant } = require("./lib/detect");
const { SoundPlayer } = require("./lib/player");
const settingsLib = require("../MMM-Control/lib/settings");

module.exports = NodeHelper.create({
	start () {
		const mod = ((global.config && global.config.modules) || []).find((m) => m.module === "MMM-Sounds" && !m.disabled);
		const own = (mod && mod.config) || {};
		this.cfg = { ...DEFAULTS, ...own, sounds: { ...DEFAULTS.sounds, ...(own.sounds || {}) }, profiles: { ...DEFAULTS.profiles, ...(own.profiles || {}) } };
		this.player = new SoundPlayer(this.cfg, { log: Log });
		this.player.enabled = settingsLib.load().sounds.enabled;
		this.memos = new Map(); // "<team id>:<game id>" or "fantasy" → detector memo

		bus.on("games", ({ team, games }) => {
			const profile = this.cfg.profiles[team.sport] || "scores";
			for (const g of games || []) {
				const key = `${team.id}:${g.id}`;
				const r = gameEvents(this.memos.get(key), g, { profile, sport: team.sport });
				this.memos.set(key, { ...r.memo, seen: Date.now() });
				const e = mostImportant(r.events); // e.g. crunch time + a lead change in one poll → just the lead change
				if (e) this.emit(e, `${team.name}: ${g.usScore ?? "-"}-${g.themScore ?? "-"}${r.events.length > 1 ? ` (also ${r.events.filter((x) => x !== e).join(", ")})` : ""}`);
			}
			this.prune();
		});
		bus.on("fantasy", (d) => {
			const r = fantasyEvents(this.memos.get("fantasy"), d);
			this.memos.set("fantasy", r.memo);
			for (const e of r.events) this.emit(e, `fantasy ${d.me}-${d.opp}`);
		});
		bus.on("settings", (s) => { if (s && s.sounds) this.player.enabled = s.sounds.enabled !== false; });
		bus.on("test", (event, reply) => { const r = this.player.play(event, { test: true }); if (typeof reply === "function") reply(r); });
		Log.log(`[MMM-Sounds] ready (${this.player.enabled ? "on" : "off"}; quiet ${this.cfg.quietHours ? `${this.cfg.quietHours.start}-${this.cfg.quietHours.end}` : "never"})`);
	},

	emit (event, why) {
		const r = this.player.play(event);
		Log.log(`[MMM-Sounds] ${event} (${why}): ${r}`);
	},

	prune () {
		const old = Date.now() - 2 * 86400e3;
		for (const [k, m] of this.memos) if (m.seen && m.seen < old) this.memos.delete(k);
	}
});
