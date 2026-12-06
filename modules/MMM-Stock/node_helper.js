const path = require("node:path");
const NodeHelper = require("node_helper");
const Log = require("logger");
const { StockStore } = require("./lib/store");
const { loadEnv } = require("./lib/env");

// The phone page (MMM-Control) can override the ticker; its saved choice wins over config.js, also right after a reboot.
function phoneOverride () {
	try { return require("../MMM-Control/lib/settings").load().stock; } catch { return {}; }
}

module.exports = NodeHelper.create({
	start () {
		this.instances = {};
	},

	socketNotificationReceived (notification, payload) {
		if (notification === "STOCK_SET") return this.setSymbol(payload);
		if (notification !== "STOCK_INIT") return;
		const { identifier } = payload;
		let { config } = payload;
		const o = phoneOverride();
		if (o && o.symbol) config = { ...config, symbol: o.symbol, name: o.symbol, assetClass: o.assetClass || undefined };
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
		const gen = inst.gen = (inst.gen || 0) + 1; // a newer poll (ticker change) supersedes this one's reschedule
		try {
			await inst.store.refresh(new Date());
		} catch (e) {
			Log.error(`[MMM-Stock] ${e.stack || e}`);
		}
		if (gen !== inst.gen) return;
		this.push(identifier);
		clearTimeout(inst.timer);
		inst.timer = setTimeout(() => this.poll(identifier), inst.store.nextDelay(new Date()));
	},

	/** Live ticker change from the phone page: drop the old quote, fetch the new one right away. */
	setSymbol ({ identifier, symbol, assetClass }) {
		const inst = this.instances[identifier];
		if (!inst || !inst.store.setSymbol({ symbol, name: symbol, assetClass })) return;
		Log.log(`[MMM-Stock] ticker changed to ${symbol}`);
		clearTimeout(inst.timer);
		this.push(identifier);
		this.poll(identifier);
	},

	push (identifier) {
		const inst = this.instances[identifier];
		if (inst) this.sendSocketNotification("STOCK_DATA", { identifier, view: inst.store.view(new Date()) });
	}
});
