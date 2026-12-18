/* MMM-Stock: up to 5 tickers as a compact table (ticker, price, % change, today's mini chart). Text and lines shrink
 * a step for each ticker added. Market status shows once underneath. Rendering only (see node_helper.js). */
Module.register("MMM-Stock", {
	defaults: {
		symbols: null, // ["UNH", "AAPL"]: up to 5 (the phone page can change them); `symbol` alone still works
		symbol: "UNH",
		align: "left", // left | right (which way the text hugs; use right in right-hand regions)
		sources: ["nasdaq", "yahoo", "finnhub"], // tried in order; finnhub is skipped unless FINNHUB_API_KEY is in .env
		spark: true, // today's mini chart per ticker (Yahoo, then Nasdaq; refreshed at most every sparkEvery)
		sparkEvery: 5 * 60 * 1000,
		// Refresh cadence by market state (ms), per ticker.
		intervals: { open: 60 * 1000, pre: 2 * 60 * 1000, after: 2 * 60 * 1000, closed: 15 * 60 * 1000 },
		staleFactor: 3, // stale after this many missed intervals…
		staleMin: 5 * 60 * 1000, // …but never sooner than this
		requestTimeout: 15 * 1000
	},

	// Sizes for 1, 2, 3, 4, 5 tickers: font px, mini chart width × height, row padding.
	SIZES: { font: [30, 30, 27, 25, 23], sparkW: [120, 150, 140, 130, 120], sparkH: [44, 40, 34, 30, 28], pad: [10, 9, 8, 7, 6] },

	start () {
		this.views = null;
		this.sendSocketNotification("STOCK_INIT", { identifier: this.identifier, config: this.config });
	},

	getStyles () {
		return ["MMM-Stock.css"];
	},

	// Tickers chosen on the phone page (MMM-Control broadcasts its settings).
	notificationReceived (notification, payload) {
		if (notification !== "CONTROL_SETTINGS" || !payload || !payload.stock || !Array.isArray(payload.stock.list)) return;
		this.sendSocketNotification("STOCK_SET", { identifier: this.identifier, list: payload.stock.list });
	},

	socketNotificationReceived (notification, payload) {
		if (notification !== "STOCK_DATA" || payload.identifier !== this.identifier) return;
		this.views = payload.views;
		this.updateDom(0);
	},

	el (tag, cls, text) {
		const e = document.createElement(tag);
		if (cls) e.className = cls;
		if (text !== undefined) e.textContent = text;
		return e;
	},

	/** Today's line, stroke only; dashed line = yesterday's close. */
	spark (sp, up, w, h) {
		const NS = "http://www.w3.org/2000/svg";
		const svg = document.createElementNS(NS, "svg");
		svg.setAttribute("class", "stock-spark");
		svg.setAttribute("width", w); svg.setAttribute("height", h); svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
		const pts = sp && Array.isArray(sp.points) ? sp.points.filter((n) => typeof n === "number" && isFinite(n)) : [];
		if (pts.length < 2) return svg;
		const ref = typeof sp.prevClose === "number" && isFinite(sp.prevClose) ? sp.prevClose : null;
		const all = ref === null ? pts : pts.concat(ref);
		const lo = Math.min(...all), hi = Math.max(...all), span = hi - lo || 1, pad = 2;
		const y = (v) => (pad + (1 - (v - lo) / span) * (h - 2 * pad)).toFixed(1);
		if (ref !== null) {
			const base = document.createElementNS(NS, "line");
			base.setAttribute("class", "stock-spark-base");
			base.setAttribute("x1", 0); base.setAttribute("x2", w); base.setAttribute("y1", y(ref)); base.setAttribute("y2", y(ref));
			svg.appendChild(base);
		}
		const path = document.createElementNS(NS, "path");
		path.setAttribute("class", `stock-spark-line ${up ? "up" : "down"}`);
		path.setAttribute("d", `M${pts.map((v, i) => `${((i / (pts.length - 1)) * w).toFixed(1)} ${y(v)}`).join("L")}`);
		svg.appendChild(path);
		return svg;
	},

	getDom () {
		const w = this.el("div", `stock align-${this.config.align}`);
		const views = this.views;
		if (!views || !views.length) return w.appendChild(this.el("span", "dimmed small", "Loading quotes…")), w;
		const i = Math.min(views.length, 5) - 1;
		const S = this.SIZES;
		const table = this.el("table", "stock-table");
		table.style.fontSize = `${S.font[i]}px`;
		for (const v of views) {
			const tr = this.el("tr", v.loaded && v.stale ? "mm-stale-row" : undefined);
			const sym = this.el("td", `stock-symbol${v.loaded && v.stale ? " mm-stale-keep" : ""}`, v.symbol);
			if (v.loaded && v.stale) sym.appendChild(this.el("span", "mm-stale-mark", "*"));
			sym.style.paddingTop = sym.style.paddingBottom = `${S.pad[i]}px`;
			tr.appendChild(sym);
			tr.appendChild(this.el("td", "stock-price bright", v.loaded ? v.price.replace(/^\$/, "") : "—"));
			if (!v.loaded) {
				const msg = this.el("td", "stock-msg dimmed", v.message);
				msg.colSpan = 2;
				tr.appendChild(msg);
			} else {
				const up = v.direction !== "down";
				const chg = this.el("td", `stock-change ${up ? "up" : "down"}`, `${v.arrow} ${views.length === 1 ? `${v.change}  ` : ""}${v.changePct}`);
				tr.appendChild(chg);
				const sp = this.el("td", "stock-spark-cell");
				if (this.config.spark) sp.appendChild(this.spark(v.spark, up, S.sparkW[i], S.sparkH[i]));
				tr.appendChild(sp);
			}
			table.appendChild(tr);
		}
		w.appendChild(table);
		const first = views.find((v) => v.loaded);
		if (first) w.appendChild(this.el("div", "stock-status dimmed", first.statusLabel));
		// Out of date: the faded rows plus one bright line saying why (shared look, see config/custom.css).
		const stale = views.filter((v) => v.loaded && v.stale);
		if (stale.length) w.appendChild(this.el("div", "mm-stale-tag", `* ${stale.length < views.length ? `${stale.map((v) => v.symbol).join(", ")}: ` : ""}${stale[0].staleText}`));
		return w;
	}
});
