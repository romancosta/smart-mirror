const path = require("node:path");
const NodeHelper = require("node_helper");
const Log = require("logger");
const { FantasyStore } = require("./lib/store");
const { loadEnv } = require("./lib/env");

module.exports = NodeHelper.create({
	start () {
		this.instances = {};
	},

	socketNotificationReceived (notification, payload) {
		if (notification !== "FANTASY_INIT") return;
		const { identifier, config } = payload;
		if (this.instances[identifier]) return this.push(identifier);
		// Optional ESPN_S2 / SWID cookies (only if the league is ever made private) come from the repo's gitignored .env.
		const env = { ...process.env, ...loadEnv([path.join(__dirname, "..", "..", ".env")], {}) };
		const store = new FantasyStore(config, { env, cacheFile: path.join(__dirname, "cache", `${identifier}.json`), log: Log });
		this.instances[identifier] = store;
		this.push(identifier); // cached score shows immediately after a reboot
		const tick = async () => {
			try {
				if (store.needsRefresh(new Date())) await store.refresh(new Date());
			} catch (e) {
				Log.error(`[MMM-Fantasy] ${e.stack || e}`);
			}
			this.push(identifier);
		};
		tick();
		setInterval(tick, 30 * 1000); // cheap: decides whether a poll is due, and keeps "stale" current
	},

	push (identifier) {
		const store = this.instances[identifier];
		if (store) this.sendSocketNotification("FANTASY_DATA", { identifier, view: store.view(new Date()) });
	}
});
