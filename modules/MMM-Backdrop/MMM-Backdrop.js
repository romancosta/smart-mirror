/* MMM-Backdrop — an optional animated scene behind the modules (beach, mountains, city…), picked and dimmed
 * from the phone remote (Screen tab → Background). Off = plain black, the default. Settings come from MMM-Control.
 * The scene fills the open space below the top widgets (clock, gauge, tides, or the news when it's on) down to the
 * bottom of the screen: each scene's empty night sky is trimmed so its picture spans that space, re-fitted whenever
 * the widgets change size. */
Module.register("MMM-Backdrop", {
	defaults: {
		fade: 140, // px over which the scene fades in below the top widgets (no hard edge)
		maxZoom: 1.3 // never enlarge a scene more than this to fill the space (keeps the sides in view)
	},

	getScripts () { return [this.file("lib/scenes.js")]; },
	getStyles () { return ["MMM-Backdrop.css"]; },

	start () {
		this.scene = null;
		this.el = document.createElement("div"); // outside the module tree, behind everything
		this.el.className = "backdrop";
		this.el.style.setProperty("--backdrop-fade", `${this.config.fade}px`);
		this.frame = document.createElement("div"); // the whole 1080x1920 scene, scaled and placed by fit()
		this.frame.className = "backdrop-frame";
		this.el.appendChild(this.frame);
		document.body.prepend(this.el);
		const later = () => { clearTimeout(this.t); this.t = setTimeout(() => this.fit(), 300); }; // after widgets settle
		this.ro = new ResizeObserver(later);
		window.addEventListener("resize", later);
	},

	notificationReceived (notification, payload) {
		if (notification === "DOM_OBJECTS_CREATED") {
			for (const r of document.querySelectorAll(".region.top .container, .region.upper.third .container")) this.ro.observe(r);
			this.fit();
			return;
		}
		if (notification !== "CONTROL_SETTINGS" || !payload || !payload.background) return;
		const { scene, level } = payload.background;
		this.level = level;
		const next = BACKDROP_SCENES[scene] ? scene : null;
		if (next === this.scene) { this.apply(); return; }
		this.scene = next;
		clearTimeout(this.swap);
		if (this.frame.childElementCount && this.el.style.opacity !== "0") { // fade the old scene out first
			this.el.style.opacity = "0";
			this.swap = setTimeout(() => this.fill(), 3000);
		} else this.fill();
	},

	fill () {
		const def = BACKDROP_SCENES[this.scene];
		this.frame.replaceChildren(...(def ? def.layers.map((spec) => {
			const [name, fx] = spec.split(":");
			const d = document.createElement("div");
			d.style.backgroundImage = `url("${this.file(`scenes/${this.scene}/${name}.svg`)}")`;
			if (fx) d.className = fx;
			return d;
		}) : []));
		this.fit();
		requestAnimationFrame(() => this.apply()); // fades in
	},

	/** Top of the open space: just below the lowest visible top widget (screen px). */
	spaceTop () {
		const rects = [...document.querySelectorAll(".region.top .module:not(.hidden), .region.upper.third .module:not(.hidden)")]
			.map((e) => e.getBoundingClientRect()).filter((r) => r.height > 0);
		return Math.max(0, ...rects.map((r) => r.bottom));
	},

	/** Scales the scene so its picture (from the scene's `top`, in 1080x1920 scene units) spans the open space,
	 * resting on the bottom of the screen and centred left to right. */
	fit () {
		const def = BACKDROP_SCENES[this.scene];
		const W = window.innerWidth;
		const top = Math.min(this.spaceTop(), window.innerHeight - 200);
		const H = window.innerHeight - top;
		const art = 1920 - ((def && def.top) || 0);
		const k = Math.max(W / 1080, Math.min(H / art, this.config.maxZoom * W / 1080));
		this.el.style.top = `${Math.round(top)}px`;
		Object.assign(this.frame.style, {
			width: `${Math.round(1080 * k)}px`,
			height: `${Math.round(1920 * k)}px`,
			left: `${Math.round((W - 1080 * k) / 2)}px`
		});
	},

	apply () {
		this.el.style.opacity = this.scene ? String(this.level / 100) : "0";
	}
});
