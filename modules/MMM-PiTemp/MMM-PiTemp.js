/* MMM-PiTemp — the Pi's CPU temperature in a small line (under the stock ticker). Text only, greyscale. */
Module.register("MMM-PiTemp", {
	defaults: {
		updateInterval: 15 * 1000, // ms between readings (min 5 s)
		units: "F", // "F" or "C"
		label: "Pi",
		hotC: 75, // at or above this (°C) the number turns bright white; the heat guard powers off at 85
		tempFile: "/sys/class/thermal/thermal_zone0/temp",
		align: "left"
	},

	getStyles () { return ["MMM-PiTemp.css"]; },

	start () {
		this.data_ = { c: null, stale: false };
		this.sendSocketNotification("PITEMP_INIT", this.config);
	},

	socketNotificationReceived (n, payload) {
		if (n !== "PITEMP_DATA") return;
		this.data_ = payload;
		this.render(); // update the text in place: no full re-render every 15 s
	},

	getDom () {
		this.node = document.createElement("div");
		this.node.className = `pitemp dimmed align-${this.config.align}`;
		this.render();
		return this.node;
	},

	render () {
		if (!this.node) return;
		const c = this.data_.c;
		const v = c === null || c === undefined ? "--" : Math.round(this.config.units === "C" ? c : c * 9 / 5 + 32);
		const text = `${this.config.label} ${v}°${this.config.units}${this.data_.stale ? "  ◌ stale" : ""}`;
		if (this.node.textContent !== text) this.node.textContent = text;
		this.node.classList.toggle("hot", c !== null && c !== undefined && c >= this.config.hotC);
	}
});
