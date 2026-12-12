/* MMM-Photo — one photo sent from the phone page (Screen tab → Photo), shown in the empty band between the top
 * widgets (tides / Pi gauge, or the news when it's on) and the sports rows. No screen position: it measures that
 * band and fits the photo inside it (aspect kept, soft edges, dimmed), re-fitting whenever the widgets change size. */
Module.register("MMM-Photo", {
	defaults: {
		margin: 40, // px kept clear above and below the photo
		maxWidth: 760, // px
		maxHeight: 900, // px
		minHeight: 160, // smaller than this (e.g. a team panel is open) → hidden until there's room again
		opacity: 0.85, // a mirror stays a mirror: the photo is a little see-through
		radius: 22 // px, rounded corners (the edges are also feathered)
	},

	getStyles () { return ["MMM-Photo.css"]; },

	start () {
		this.el = document.createElement("div");
		this.el.className = "mm-photo";
		this.img = document.createElement("img");
		this.img.alt = "";
		this.img.addEventListener("load", () => this.fit());
		this.el.appendChild(this.img);
		this.el.style.setProperty("--photo-radius", `${this.config.radius}px`);
		this.el.style.setProperty("--photo-opacity", String(this.config.opacity));
		document.body.appendChild(this.el);
		const later = () => { clearTimeout(this.t); this.t = setTimeout(() => this.fit(), 300); }; // after widgets settle
		this.ro = new ResizeObserver(later);
		window.addEventListener("resize", later);
	},

	notificationReceived (notification, payload) {
		if (notification === "DOM_OBJECTS_CREATED") {
			for (const r of document.querySelectorAll(".region.top .container, .region.upper.third .container, .region.bottom.bar .container")) this.ro.observe(r);
			this.fit();
		} else if (notification === "CONTROL_PHOTO") {
			const src = payload && typeof payload.src === "string" && payload.src.startsWith("data:image/jpeg;base64,") ? payload.src : null;
			if (!src) { this.el.classList.remove("show"); this.img.removeAttribute("src"); return; }
			this.img.src = src; // fit() runs on load
		}
	},

	/** The free band: below the lowest visible top widget, above the highest visible bottom one (screen px). */
	band () {
		const visible = (sel) => [...document.querySelectorAll(sel)].map((e) => e.getBoundingClientRect()).filter((r) => r.height > 0);
		const tops = visible(".region.top .module:not(.hidden), .region.upper.third .module:not(.hidden)");
		const bottoms = visible(".region.bottom.bar .module:not(.hidden)");
		const top = Math.max(0, ...tops.map((r) => r.bottom));
		const bottom = Math.min(window.innerHeight, ...bottoms.map((r) => r.top));
		return { top: top + this.config.margin, bottom: bottom - this.config.margin };
	},

	fit () {
		if (!this.img.getAttribute("src") || !this.img.naturalWidth) return;
		const c = this.config;
		const { top, bottom } = this.band();
		const k = Math.min((bottom - top) / this.img.naturalHeight, c.maxHeight / this.img.naturalHeight, c.maxWidth / this.img.naturalWidth);
		const w = Math.round(this.img.naturalWidth * k);
		const h = Math.round(this.img.naturalHeight * k);
		if (!(h >= c.minHeight)) { this.el.classList.remove("show"); return; }
		Object.assign(this.el.style, { width: `${w}px`, height: `${h}px`, left: `${Math.round((window.innerWidth - w) / 2)}px`, top: `${Math.round(top + (bottom - top - h) / 2)}px` });
		this.el.classList.add("show");
	}
});
