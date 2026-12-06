/* MMM-Stock — one ticker: price, $ change, % change, market status. Rendering only (see node_helper.js). */
Module.register("MMM-Stock", {
	defaults: {
		symbol: "UNH",
		align: "left", // left | right (which way the text hugs; use right in right-hand regions)
		name: "", // optional display name; defaults to the symbol
		sources: ["nasdaq", "yahoo", "finnhub"], // tried in order; finnhub is skipped unless FINNHUB_API_KEY is in .env
		// Refresh cadence by market state (ms).
		intervals: { open: 60 * 1000, pre: 2 * 60 * 1000, after: 2 * 60 * 1000, closed: 15 * 60 * 1000 },
		staleFactor: 3, // stale after this many missed intervals…
		staleMin: 5 * 60 * 1000, // …but never sooner than this
		requestTimeout: 15 * 1000
	},

	start () {
		this.view = null;
		this.sendSocketNotification("STOCK_INIT", { identifier: this.identifier, config: this.config });
	},

	getStyles () {
		return ["MMM-Stock.css"];
	},

	// Ticker chosen on the phone page (MMM-Control broadcasts its settings).
	notificationReceived (notification, payload) {
		if (notification !== "CONTROL_SETTINGS" || !payload || !payload.stock || !payload.stock.symbol) return;
		this.sendSocketNotification("STOCK_SET", { identifier: this.identifier, symbol: payload.stock.symbol, assetClass: payload.stock.assetClass });
	},

	socketNotificationReceived (notification, payload) {
		if (notification !== "STOCK_DATA" || payload.identifier !== this.identifier) return;
		this.view = payload.view;
		this.updateDom(0);
	},

	el (tag, cls, text) {
		const e = document.createElement(tag);
		if (cls) e.className = cls;
		if (text !== undefined) e.textContent = text;
		return e;
	},

	getDom () {
		const w = this.el("div", `stock align-${this.config.align}`);
		const v = this.view;
		if (!v) return w.appendChild(this.el("span", "dimmed small", "Loading quote…")), w;
		const head = this.el("div", "stock-head");
		head.appendChild(this.el("span", "stock-symbol dimmed", v.name || v.symbol));
		head.appendChild(this.el("span", "stock-price bright", v.loaded ? v.price : "—"));
		w.appendChild(head);
		if (!v.loaded) return w.appendChild(this.el("div", "stock-msg dimmed", v.message)), w;
		const chg = this.el("div", `stock-change ${v.direction === "down" ? "down" : "up"}`);
		chg.textContent = `${v.arrow} ${v.change}  (${v.changePct})`;
		w.appendChild(chg);
		w.appendChild(this.el("div", "stock-status dimmed", `${v.statusLabel}${v.stale ? "  ◌ stale" : ""}`));
		return w;
	}
});
