/* MMM-PiTemp — the Pi's CPU temperature as a small car-style temperature gauge (C … H) under the stock ticker.
 * Greyscale strokes only: thin grey dial, a bright band for the danger zone, a white needle, the reading below. */
Module.register("MMM-PiTemp", {
	defaults: {
		updateInterval: 15 * 1000, // ms between readings (min 5 s)
		units: "F", // the number under the needle: "F" or "C"
		label: "Pi",
		minC: 40, // dial range (°C): "C" end…
		maxC: 85, // …"H" end = where the overheat guard powers the Pi off
		warnC: 75, // danger band starts here (the Pi 4 throttles at 80); the reading turns bright from here too
		width: 170, // px
		tempFile: "/sys/class/thermal/thermal_zone0/temp"
	},

	getScripts () { return [this.file("gauge.js")]; },
	getStyles () { return ["MMM-PiTemp.css"]; },

	start () {
		this.reading = { c: null, stale: false };
		this.sendSocketNotification("PITEMP_INIT", this.config);
	},

	socketNotificationReceived (n, payload) {
		if (n !== "PITEMP_DATA") return;
		this.reading = payload;
		this.render(); // move the needle and change the text in place: no re-render every 15 s
	},

	svg (tag, attrs, parent) {
		const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
		for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
		if (parent) parent.appendChild(e);
		return e;
	},

	getDom () {
		const c = this.config;
		const L = PiTempGauge.layout(c.width, c);
		const wrap = document.createElement("div");
		wrap.className = "pitemp";
		const s = this.svg("svg", { width: L.w, height: L.h + 4, viewBox: `0 -4 ${L.w} ${L.h + 4}`, "aria-label": "Pi temperature" }, wrap);
		this.svg("path", { d: L.track, class: "pt-track" }, s);
		this.svg("path", { d: L.danger, class: "pt-danger" }, s);
		for (const t of L.ticks) this.svg("path", { d: t, class: "pt-tick" }, s);
		const cl = this.svg("text", { x: L.cLabel[0], y: L.cLabel[1] + 4, class: "pt-end", "text-anchor": "middle" }, s); cl.textContent = "C";
		const hl = this.svg("text", { x: L.hLabel[0], y: L.hLabel[1] + 4, class: "pt-end", "text-anchor": "middle" }, s); hl.textContent = "H";
		this.needle = this.svg("g", { class: "pt-needle" }, s);
		this.needle.style.transformOrigin = `${L.cx}px ${L.cy}px`;
		this.svg("line", { x1: L.cx, y1: L.cy, x2: L.cx, y2: L.cy - L.r + 9 }, this.needle);
		this.svg("circle", { cx: L.cx, cy: L.cy, r: 3.5, class: "pt-hub" }, s);
		this.value = document.createElement("div");
		this.value.className = "pt-value";
		wrap.appendChild(this.value);
		this.wrap = wrap;
		this.render();
		return wrap;
	},

	render () {
		if (!this.needle) return;
		const { c, stale } = this.reading;
		const has = c !== null && c !== undefined;
		this.needle.style.transform = `rotate(${PiTempGauge.angleFor(has ? c : null, this.config.minC, this.config.maxC)}deg)`;
		const v = has ? Math.round(this.config.units === "C" ? c : c * 9 / 5 + 32) : "--";
		const text = `${this.config.label} ${v}°${this.config.units}${stale ? "  ◌ stale" : ""}`;
		if (this.value.textContent !== text) this.value.textContent = text;
		this.wrap.classList.toggle("hot", has && c >= this.config.warnC);
		this.wrap.classList.toggle("none", !has);
	}
});
