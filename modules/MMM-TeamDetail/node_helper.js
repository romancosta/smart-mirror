/* Server side: keeps each team's detail data warm in the background, refreshes it when a panel opens, pushes views. */
const path = require("node:path");
const NodeHelper = require("node_helper");
const Log = require("logger");
const { DetailStore } = require("./lib/store");

module.exports = NodeHelper.create({
	start () {
		this.inst = {};
	},

	socketNotificationReceived (notification, payload) {
		const { identifier } = payload || {};
		if (notification === "TD_INIT") return this.setup(identifier, payload.config);
		const inst = this.inst[identifier];
		if (!inst) return;
		if (notification === "TD_OPEN") this.open(identifier, String(payload.team), payload.choice);
		else if (notification === "TD_CLOSE") inst.open = null;
	},

	setup (identifier, config) {
		if (this.inst[identifier]) return;
		const store = new DetailStore(config, { cacheFile: path.join(__dirname, "cache", `${identifier}.json`), log: Log });
		const inst = this.inst[identifier] = { store, config, open: null };
		// Background warm-up, one team at a time, starting after the rest of the mirror has loaded.
		const warm = async () => {
			for (const t of config.teams) {
				if (store.needsRefresh(String(t.id), new Date(), config.updateInterval)) await store.refresh(String(t.id)).catch((e) => Log.error(`[MMM-TeamDetail] ${e.stack || e}`));
			}
		};
		// Checked every minute: needsRefresh fetches a team once per updateInterval, or within minutes after a failure.
		let warming = false;
		const tick = async () => {
			if (warming) return;
			warming = true;
			try { await warm(); } finally { warming = false; }
		};
		setTimeout(() => { tick(); setInterval(tick, 60 * 1000); }, config.startDelay);
		// While a panel is open, keep relative times ("3h ago", "Today") current.
		setInterval(() => { if (inst.open) this.push(identifier); }, 30 * 1000);
	},

	async open (identifier, team, choice) {
		const inst = this.inst[identifier];
		inst.open = { team, choice };
		this.push(identifier); // cached data right away
		if (inst.store.needsRefresh(team, new Date(), inst.config.refreshAfter)) {
			try { await inst.store.refresh(team); } catch (e) { Log.error(`[MMM-TeamDetail] ${e.stack || e}`); }
			if (inst.open && inst.open.team === team) this.push(identifier);
		}
	},

	push (identifier) {
		const inst = this.inst[identifier];
		if (!inst || !inst.open) return;
		this.sendSocketNotification("TD_VIEW", { identifier, view: inst.store.view(inst.open.team, inst.open.choice, new Date()) });
	}
});
