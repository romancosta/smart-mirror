/* MMM-Egg — an easter egg from the phone page's unmarked egg: a stick figure walks across the middle of the mirror,
 * stops, turns to face you, flips you off, turns back and walks out. White strokes only. The news widget is
 * hidden for the duration (lockString, so nothing else can bring it back mid-act) and restored afterwards. */
Module.register("MMM-Egg", {
	defaults: {
		heightPx: 420, // figure height on screen
		strokePx: 7,
		speed: 260, // px/s walking
		pause: 0.5, turn: 0.45, raise: 0.5, hold: 2.2, lower: 0.45, // seconds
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
		const s = this.svg("svg", { viewBox: "-40 -102 80 106", height: this.config.heightPx, class: "egg-fig" }, layer);
		const g = { "stroke-width": this.config.strokePx, "vector-effect": "non-scaling-stroke" };
		const parts = {
			head: this.svg("circle", { ...g }, s),
			torso: this.svg("polyline", { ...g }, s),
			legL: this.svg("polyline", { ...g }, s), legR: this.svg("polyline", { ...g }, s),
			armL: this.svg("polyline", { ...g }, s), armR: this.svg("polyline", { ...g }, s),
			hand: this.svg("path", { ...g, "stroke-width": Math.max(3, this.config.strokePx - 2) }, s)
		};
		document.body.appendChild(layer);
		return { layer, s, parts };
	},

	draw (sk) {
		const P = this.fig.parts;
		const pts = (a) => a.map((p) => p.join(",")).join(" ");
		P.head.setAttribute("cx", sk.head[0]); P.head.setAttribute("cy", sk.head[1]); P.head.setAttribute("r", sk.head[2]);
		for (const k of ["torso", "legL", "legR", "armL", "armR"]) P[k].setAttribute("points", pts(sk[k]));
		const h = sk.hand;
		P.hand.style.opacity = h ? h.o : 0;
		if (h) P.hand.setAttribute("d", h.d);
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
		const cfg = { screenW, figW, speed: c.speed, stride: c.heightPx * 0.85, pause: c.pause, turn: c.turn, raise: c.raise, hold: c.hold, lower: c.lower };
		const w = c.heightPx * 80 / 106; // the svg's width (viewBox aspect); no layout reads per frame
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
			this.fig.s.style.transform = `translate(${Math.round(f.x - w / 2)}px, ${top}px) scaleX(${f.scaleX.toFixed(3)})`;
			this.draw(EggPose.skeleton(f));
			requestAnimationFrame(step);
		};
		requestAnimationFrame(step);
	}
});
