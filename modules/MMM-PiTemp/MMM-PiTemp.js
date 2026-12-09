/* MMM-PiTemp — the Pi's CPU temperature as a small car-style temperature gauge (C … H) under the stock ticker.
 * Greyscale strokes only: thin grey dial, a bright band for the danger zone, a white needle, the reading below. */
Module.register("MMM-PiTemp", {
	defaults: {
		updateInterval: 15 * 1000, // ms between readings (min 5 s)
		units: "F", // the number under the needle: "F" or "C"
		label: "Pi",
		minC: 30, // dial range (°C): "C" end (a cool idle Pi sits around 35-45)…
		maxC: 85, // …"H" end = where the overheat guard powers the Pi off
		warnC: 75, // danger band starts here (the Pi 4 throttles at 80); the reading turns bright from here too
		width: 100, // px (the dial scales with it)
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
		const pad = Math.ceil(4 * L.k);
		const s = this.svg("svg", { width: L.w, height: L.h + pad, viewBox: `0 ${-pad} ${L.w} ${L.h + pad}`, "aria-label": "Pi temperature" }, wrap);
		this.svg("path", { d: L.track, class: "pt-track" }, s);
		this.svg("path", { d: L.danger, class: "pt-danger" }, s);
		for (const t of L.ticks) this.svg("path", { d: t, class: "pt-tick" }, s);
		const cl = this.svg("text", { x: L.cLabel[0], y: L.cLabel[1] + 4 * L.k, class: "pt-end", "font-size": Math.max(8, Math.round(15 * L.k)), "text-anchor": "middle" }, s); cl.textContent = "C";
		const hl = this.svg("text", { x: L.hLabel[0], y: L.hLabel[1] + 4 * L.k, class: "pt-end", "font-size": Math.max(8, Math.round(15 * L.k)), "text-anchor": "middle" }, s); hl.textContent = "H";
		this.needle = this.svg("g", { class: "pt-needle" }, s);
		this.needle.style.transformOrigin = `${L.cx}px ${L.cy}px`;
		this.svg("line", { x1: L.cx, y1: L.cy, x2: L.cx, y2: L.cy - L.needleLen }, this.needle);
		this.svg("circle", { cx: L.cx, cy: L.cy, r: Math.max(2, 3.5 * L.k), class: "pt-hub" }, s);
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
