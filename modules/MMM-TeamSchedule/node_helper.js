/* Server side: polls ESPN, keeps last-good data on disk, pushes display rows to the front end. */
const path = require("node:path");
const NodeHelper = require("node_helper");
const Log = require("logger");
const { TeamStore } = require("./lib/store");
const soundsBus = require("../MMM-Sounds/lib/bus");

module.exports = NodeHelper.create({
	start () {
		this.instances = {};
	},

	socketNotificationReceived (notification, payload) {
		if (notification !== "TS_INIT") return;
		const { identifier, config } = payload;
		const existing = this.instances[identifier];
		if (existing) { // browser reload: resend what we have right away
			this.push(identifier);
			return;
		}
		const store = new TeamStore(config, {
			cacheFile: path.join(__dirname, "cache", `${identifier}.json`),
			log: Log
		});
		this.instances[identifier] = { store, timer: null };
		this.push(identifier); // show cached (stale) data immediately after a reboot
		this.poll(identifier);
		// Re-render once a minute without fetching so "Today/Tomorrow" and last/next roll over on time.
		setInterval(() => this.push(identifier), 60 * 1000);
	},

	async poll (identifier) {
		const inst = this.instances[identifier];
		try {
			const now = new Date();
			await inst.store.refreshAll(now);
			for (const snap of inst.store.soundFeed(now)) soundsBus.emit("games", snap); // sound cues (no-op without MMM-Sounds)
		} catch (e) {
			Log.error(`[MMM-TeamSchedule] unexpected error: ${e.stack || e}`);
		}
		this.push(identifier);
		clearTimeout(inst.timer);
		inst.timer = setTimeout(() => this.poll(identifier), inst.store.nextDelay(new Date()));
	},

	push (identifier) {
		const inst = this.instances[identifier];
		if (!inst) return;
		this.sendSocketNotification("TS_DATA", { identifier, rows: inst.store.rows(new Date()) });
	}
});
