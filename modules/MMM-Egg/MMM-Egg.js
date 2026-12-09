/* MMM-Egg — an easter egg from the phone page's unmarked egg: a stick figure walks across the middle of the mirror,
 * stops, turns to face you, thrusts a middle finger at you, turns back and walks out. White on black. The news widget is
 * hidden for the duration (lockString, so nothing else can bring it back mid-act) and restored afterwards. */
Module.register("MMM-Egg", {
	defaults: {
		heightPx: 420, // figure height on screen
		speed: 190, // px/s: a slow stroll
		pause: 0.5, turn: 0.45, raise: 0.3, hold: 0.9, lower: 0.3, // seconds (the gesture: 1.5 s in all)
		hide: ["MMM-CenterNews"] // hidden while it plays
	},

	getScripts () { return [this.file("pose.js")]; },
	getStyles () { return ["MMM-Egg.css"]; },

	start () { this.playing = false; },

	notificationReceived (n) {
		if (n === "EASTER_EGG" && !this.playing) this.play();
	},

	svg (tag, attrs, parent) {
		const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
		for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
		if (parent) parent.appendChild(e);
		return e;
	},

	build () {
		const layer = document.createElement("div");
		layer.className = "egg-layer";
		const s = this.svg("svg", { viewBox: "-40 -112 80 116", height: this.config.heightPx, class: "egg-fig" }, layer);
		document.body.appendChild(layer);
		return { layer, s, els: new Map(), order: "" };
	},

	/** Draw one frame's primitives (back to front). Elements are reused; the DOM order changes only when the set does. */
	draw (prims) {
		const F = this.fig;
		const order = prims.map((p) => `${p.tag}:${p.id}`).join(" ");
		for (const p of prims) {
			const key = `${p.tag}:${p.id}`;
			let el = F.els.get(key);
			if (!el) { el = this.svg(p.tag, { "stroke-linecap": "round", "stroke-linejoin": "round" }); F.els.set(key, el); }
			for (const [k, v] of Object.entries(p.a)) el.setAttribute(k, String(v));
		}
		if (order !== F.order) {
			F.s.replaceChildren(...prims.map((p) => F.els.get(`${p.tag}:${p.id}`)));
			F.order = order;
		}
	},

	others () { return MM.getModules().filter((m) => this.config.hide.includes(m.name)); },

	play () {
		this.playing = true;
		const lock = { lockString: "easter-egg" };
		this.others().forEach((m) => m.hide(300, () => {}, lock));
		this.fig = this.fig || this.build();
		const c = this.config;
		const screenW = window.innerWidth;
		const figW = c.heightPx * 0.45;
		const cfg = { screenW, figW, speed: c.speed, stride: c.heightPx * 1.05, pause: c.pause, turn: c.turn, raise: c.raise, hold: c.hold, lower: c.lower };
		const w = c.heightPx * 80 / 116; // the svg's width (viewBox aspect); no layout reads per frame
		const top = Math.round(window.innerHeight / 2 - c.heightPx / 2);
		this.fig.layer.style.display = "block";
		const t0 = performance.now();
		const finish = () => {
			this.fig.layer.style.display = "none";
			this.others().forEach((m) => m.show(300, () => {}, lock));
			this.playing = false;
		};
		const step = (now) => {
			const f = EggPose.frame((now - t0) / 1000, cfg);
			if (f.done) return finish();
			const sk = EggPose.skeleton(f);
			this.fig.s.style.transform = `translate(${Math.round(f.x - w / 2)}px, ${top}px) scale(${(f.scaleX * sk.zoom).toFixed(3)}, ${sk.zoom})`;
			this.draw(sk.prims);
			requestAnimationFrame(step);
		};
		requestAnimationFrame(step);
	}
});
