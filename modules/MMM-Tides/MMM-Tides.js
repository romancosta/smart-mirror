/* MMM-Tides — today's high tides (prominent) and lows (dim) from NOAA CO-OPS. Rendering only. */
Module.register("MMM-Tides", {
	defaults: {
		station: "8722979", // NOAA station id (Hollywood Beach, FL)
		stationName: "Hollywood Beach",
		datum: "MLLW",
		units: "english", // english (ft) | metric (m)
		timeZone: "America/New_York",
		days: 2, // fetch today + tomorrow so "next high" works after the last high of the day
		align: "left", // left | right
		showLows: true,
		showHeights: true,
		updateInterval: 6 * 60 * 60 * 1000, // refetch cadence (also refetches right after midnight)
		retryInterval: 10 * 60 * 1000, // minimum gap between attempts after a failure
		staleAfter: 24 * 60 * 60 * 1000, // failing this long → "stale" marker
		requestTimeout: 15 * 1000,
		apiBase: "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter"
	},

	start () {
		this.view = null;
		this.sendSocketNotification("TIDES_INIT", { identifier: this.identifier, config: this.config });
	},

	getStyles () {
		return ["MMM-Tides.css"];
	},

	socketNotificationReceived (notification, payload) {
		if (notification !== "TIDES_DATA" || payload.identifier !== this.identifier) return;
		this.view = payload.view;
		this.updateDom(0);
	},

	/** Out of date: keep this title bright and add the asterisk the footnote explains (shared look, config/custom.css). */
	markStale (title) {
		if (!title) return;
		title.classList.add("mm-stale-keep");
		const m = document.createElement("span");
		m.className = "mm-stale-mark";
		m.textContent = "*";
		title.appendChild(m);
	},

	el (tag, cls, text) {
		const e = document.createElement(tag);
		if (cls) e.className = cls;
		if (text !== undefined) e.textContent = text;
		return e;
	},

	getDom () {
		const w = this.el("div", `tides align-${this.config.align}`);
		const v = this.view;
		if (!v) return w.appendChild(this.el("span", "dimmed small", "Loading tides…")), w;
		w.appendChild(this.el("div", "tides-title dimmed", "HIGH TIDE"));
		if (!v.loaded) return w.appendChild(this.el("div", "tides-msg dimmed", v.message)), w;
		// Out of date: everything but this line is faded (shared look, config/custom.css).
		if (v.stale && v.staleText) {
			w.classList.add("mm-stale");
			this.markStale(w.querySelector(".tides-title"));
			w.appendChild(this.el("div", "mm-stale-tag", `* ${v.staleText}`));
		}

		const highs = this.el("div", "tides-highs");
		for (const h of v.highs) {
			const item = this.el("span", `tides-high ${h.past ? "past" : "bright"}`);
			item.appendChild(this.el("span", "tides-time", h.time));
			if (this.config.showHeights) item.appendChild(this.el("span", "tides-ht", ` ${h.height}`));
			highs.appendChild(item);
		}
		if (!v.highs.length) highs.appendChild(this.el("span", "dimmed", "none today"));
		w.appendChild(highs);
		if (v.nextHigh) w.appendChild(this.el("div", "tides-next dimmed", `next high  ${v.nextHigh.day} ${v.nextHigh.time}`));
		if (v.showLows && v.lows.length) w.appendChild(this.el("div", "tides-lows dimmed", `low  ${v.lows.map((l) => l.time).join("  ·  ")}`));
		if (v.stationName) w.appendChild(this.el("div", "tides-station dimmed xsmall", v.stationName));
		return w;
	}
});
