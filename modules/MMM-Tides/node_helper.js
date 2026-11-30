const path = require("node:path");
const NodeHelper = require("node_helper");
const Log = require("logger");
const { TideStore } = require("./lib/store");

module.exports = NodeHelper.create({
	start () {
		this.instances = {};
	},

	socketNotificationReceived (notification, payload) {
		if (notification !== "TIDES_INIT") return;
		const { identifier, config } = payload;
		if (this.instances[identifier]) return this.push(identifier);
		const store = new TideStore(config, { cacheFile: path.join(__dirname, "cache", `${identifier}.json`), log: Log });
		this.instances[identifier] = store;
		this.push(identifier); // cached data (e.g. after a reboot) shows immediately
		// One light tick per minute: roll "past" highs, refetch at midnight rollover or when the interval elapses.
		const tick = async () => {
			try {
				if (store.needsRefresh(new Date())) await store.refresh(new Date());
			} catch (e) {
				Log.error(`[MMM-Tides] ${e.stack || e}`);
			}
			this.push(identifier);
		};
		tick();
		setInterval(tick, 60 * 1000);
	},

	push (identifier) {
		const store = this.instances[identifier];
		if (store) this.sendSocketNotification("TIDES_DATA", { identifier, view: store.view(new Date()) });
	}
});
