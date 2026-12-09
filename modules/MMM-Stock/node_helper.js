const path = require("node:path");
const NodeHelper = require("node_helper");
const Log = require("logger");
const { StockStore } = require("./lib/store");
const { loadEnv } = require("./lib/env");
const { stockList, MAX_STOCKS } = require("./lib/list");

// The phone page (MMM-Control) can override the list; its saved choice wins over config.js, also right after a reboot.
function phoneOverride () {
	try { return require("../MMM-Control/lib/settings").load().stock; } catch { return {}; }
}

module.exports = NodeHelper.create({
	start () {
		this.instances = {};
	},

	socketNotificationReceived (notification, payload) {
		if (notification === "STOCK_SET") return this.setList(payload.identifier, payload.list);
		if (notification !== "STOCK_INIT") return;
		const { identifier, config } = payload;
		if (this.instances[identifier]) return this.push(identifier);
		// Optional key lives in the repo's gitignored .env (this module is symlinked from <repo>/modules/).
		const env = loadEnv([path.join(__dirname, "..", "..", ".env")]);
		this.instances[identifier] = { config, finnhubKey: env.FINNHUB_API_KEY || "", stocks: new Map() };
		const o = phoneOverride();
		this.setList(identifier, o && o.list ? o.list : stockList(config));
		setInterval(() => this.push(identifier), 30 * 1000); // keep status label/staleness current between fetches
	},

	/** One store (own cache file, own polling timer) per ticker; tickers no longer listed are dropped. */
	setList (identifier, list) {
		const inst = this.instances[identifier];
		if (!inst || !Array.isArray(list)) return;
		let want = list.filter((s) => s && /^[A-Z]{1,5}(\.[A-Z]{1,2})?$/.test(s.symbol)).slice(0, MAX_STOCKS);
		if (!want.length) {
			if (inst.stocks.size) return;
			Log.warn("[MMM-Stock] no valid ticker configured; showing UNH");
			want = [{ symbol: "UNH" }];
		}
		const same = want.length === inst.stocks.size && want.every((s, i) => [...inst.stocks.keys()][i] === s.symbol);
		for (const s of want) { // a newly learned asset class (ETF) applies to a store that's already running
			const e = inst.stocks.get(s.symbol);
			if (e && s.assetClass && e.store.config.assetClass !== s.assetClass) e.store.config = { ...e.store.config, assetClass: s.assetClass };
		}
		if (same) return;
		const old = inst.stocks;
		inst.stocks = new Map();
		want.forEach((s, i) => {
			let entry = old.get(s.symbol);
			old.delete(s.symbol);
			if (!entry) {
				const store = new StockStore({ ...inst.config, symbol: s.symbol, name: s.symbol, assetClass: s.assetClass || undefined }, {
					finnhubKey: inst.finnhubKey,
					cacheFile: path.join(__dirname, "cache", `${identifier}-${s.symbol}.json`),
					log: Log
				});
				entry = { store, timer: setTimeout(() => this.poll(identifier, s.symbol), i * 1500) }; // stagger first fetches
			}
			inst.stocks.set(s.symbol, entry);
		});
		for (const e of old.values()) { clearTimeout(e.timer); e.dead = true; }
		Log.log(`[MMM-Stock] showing ${want.map((s) => s.symbol).join(", ")}`);
		this.push(identifier);
	},

	async poll (identifier, symbol) {
		const inst = this.instances[identifier];
		const entry = inst && inst.stocks.get(symbol);
		if (!entry || entry.dead) return;
		try {
			await entry.store.refresh(new Date());
		} catch (e) {
			Log.error(`[MMM-Stock] ${e.stack || e}`);
		}
		if (entry.dead) return;
		this.push(identifier); // the quote shows right away…
		clearTimeout(entry.timer);
		entry.timer = setTimeout(() => this.poll(identifier, symbol), entry.store.nextDelay(new Date()));
		try { // …then the mini chart, which may be slower
			await entry.store.refreshSpark(new Date());
		} catch (e) {
			Log.error(`[MMM-Stock] ${e.stack || e}`);
		}
		if (entry.dead) return;
		this.push(identifier);
	},

	push (identifier) {
		const inst = this.instances[identifier];
		if (!inst) return;
		const now = new Date();
		this.sendSocketNotification("STOCK_DATA", { identifier, views: [...inst.stocks.values()].map((e) => e.store.view(now)) });
	}
});
