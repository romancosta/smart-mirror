const path = require("node:path");
const NodeHelper = require("node_helper");
const Log = require("logger");
const { StockStore } = require("./lib/store");
const { loadEnv } = require("./lib/env");

module.exports = NodeHelper.create({
	start () {
		this.instances = {};
	},

	socketNotificationReceived (notification, payload) {
		if (notification !== "STOCK_INIT") return;
		const { identifier, config } = payload;
		if (this.instances[identifier]) return this.push(identifier);
		// Optional key lives in the repo's gitignored .env (this module is symlinked from <repo>/modules/).
		const env = loadEnv([path.join(__dirname, "..", "..", ".env")]);
		const store = new StockStore(config, {
			finnhubKey: env.FINNHUB_API_KEY || "",
			cacheFile: path.join(__dirname, "cache", `${identifier}.json`),
			log: Log
		});
		this.instances[identifier] = { store, timer: null };
		this.push(identifier);
		this.poll(identifier);
		setInterval(() => this.push(identifier), 30 * 1000); // keep status label/staleness current between fetches
	},

	async poll (identifier) {
		const inst = this.instances[identifier];
		try {
			await inst.store.refresh(new Date());
		} catch (e) {
			Log.error(`[MMM-Stock] ${e.stack || e}`);
		}
		this.push(identifier);
		inst.timer = setTimeout(() => this.poll(identifier), inst.store.nextDelay(new Date()));
	},

	push (identifier) {
		const inst = this.instances[identifier];
		if (inst) this.sendSocketNotification("STOCK_DATA", { identifier, view: inst.store.view(new Date()) });
	}
});
