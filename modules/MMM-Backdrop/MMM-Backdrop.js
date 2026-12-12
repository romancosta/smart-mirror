/* MMM-Backdrop — an optional animated scene behind the modules (beach, mountains, city…), picked and dimmed
 * from the phone remote (Screen tab → Background). Off = plain black, the default. Settings come from MMM-Control. */
Module.register("MMM-Backdrop", {
	getScripts () { return [this.file("lib/scenes.js")]; },
	getStyles () { return ["MMM-Backdrop.css"]; },

	start () {
		this.scene = null;
		this.el = document.createElement("div"); // outside the module tree, behind everything
		this.el.className = "backdrop";
		document.body.prepend(this.el);
	},

	notificationReceived (notification, payload) {
		if (notification !== "CONTROL_SETTINGS" || !payload || !payload.background) return;
		const { scene, level } = payload.background;
		this.level = level;
		const next = BACKDROP_SCENES[scene] ? scene : null;
		if (next === this.scene) { this.apply(); return; }
		this.scene = next;
		clearTimeout(this.swap);
		if (this.el.childElementCount && this.el.style.opacity !== "0") { // fade the old scene out first
			this.el.style.opacity = "0";
			this.swap = setTimeout(() => this.fill(), 3000);
		} else this.fill();
	},

	fill () {
		const def = BACKDROP_SCENES[this.scene];
		this.el.replaceChildren(...(def ? def.layers.map((spec) => {
			const [name, fx] = spec.split(":");
			const d = document.createElement("div");
			d.style.backgroundImage = `url("${this.file(`scenes/${this.scene}/${name}.svg`)}")`;
			if (fx) d.className = fx;
			return d;
		}) : []));
		requestAnimationFrame(() => this.apply()); // fades in
	},

	apply () {
		this.el.style.opacity = this.scene ? String(this.level / 100) : "0";
	}
});
