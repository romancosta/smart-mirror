/* MMM-Egg — little animations of one stick character across the middle of the mirror. White on black. The news widget
 * is hidden while one plays (lockString, so nothing else can bring it back mid-act) and restored afterwards.
 *   opinion — the phone page's unmarked egg: he strolls in, turns to face you, shares his opinion, strolls out.
 *   the rest (acts.js) play at random by themselves (max a few a day, an hour apart: see `random`; lib/schedule.js):
 *   cartwheel, sprint, runby, wipeout, parabike, moonwalk, pogo, skate, peekaboo.
 *   The phone page menu (Settings → Animations) plays any of them right away (not counted toward the daily limit). */
Module.register("MMM-Egg", {
	defaults: {
		heightPx: 420, // figure height on screen
		cartwheelSpeed: 460, // px/s across the screen
		// Random extra animations (server-side schedule, saved so a restart can't reset the limits):
		random: {
			enabled: true,
			animations: ["cartwheel", "sprint", "runby", "wipeout", "parabike", "moonwalk", "pogo", "skate", "peekaboo"],
			maxPerDay: 5,
			minGapMinutes: 60, // at least this long since the last one (60 → never two in one hour)
			extraMinutesMax: 300, // …then a random 1…this many minutes more (≈4 a day in the window, 2-5)
			window: { start: "08:00", end: "22:00" }, // only while someone's likely to see it
			timeZone: "America/New_York"
		},
		speed: 190, // px/s: a slow stroll
		pause: 0.5, turn: 0.45, raise: 0.3, hold: 0.9, lower: 0.3, // seconds (the gesture: 1.5 s in all)
		hide: ["MMM-CenterNews"] // hidden while it plays
	},

	getScripts () { return [this.file("pose.js"), this.file("acts.js")]; },
	getStyles () { return ["MMM-Egg.css"]; },

	start () {
		this.playing = false;
		this.panelUntil = 0;
		this.sendSocketNotification("EGG_INIT", { random: this.config.random });
	},

	notificationReceived (n, p) {
		if (n === "EASTER_EGG" && !this.playing) this.play(p && p.act === "next" ? this.nextPreview() : p && EggActs.KINDS.includes(p.act) ? p.act : "opinion");
		// A team / fantasy panel is up in the middle: random animations wait (the expiry covers a missed "close").
		else if (n === "TEAM_DETAIL_OPEN" || n === "FANTASY_DETAIL_OPEN") this.panelUntil = Date.now() + 130 * 1000;
		else if (n === "TEAM_DETAIL_CLOSE" || n === "FANTASY_DETAIL_CLOSE") this.panelUntil = 0;
	},

	socketNotificationReceived (n, p) {
		if (n !== "EGG_PLAY" || !p || !EggActs.RANDOM.includes(p.animation) || this.playing || Date.now() < this.panelUntil) return;
		this.play(p.animation);
		this.sendSocketNotification("EGG_STARTED", { id: p.id }); // only now does it count toward the daily limit
	},

	/** Preview: each long press plays the next act of the random list, round and round. */
	nextPreview () {
		const list = this.config.random.animations.filter((a) => EggActs.RANDOM.includes(a));
		if (!list.length) return "cartwheel";
		this.previewAt = ((this.previewAt ?? -1) + 1) % list.length;
		return list[this.previewAt];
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

	/** Settings an act needs, measured once per play (no layout reads per frame). */
	stage () {
		const c = this.config;
		const u = c.heightPx / 116; // px per figure unit (the svg's viewBox is 116 tall)
		const top = Math.round(window.innerHeight / 2 - c.heightPx / 2);
		return {
			screenW: window.innerWidth, screenH: window.innerHeight, H: c.heightPx, u, top, groundY: top + 112 * u,
			speed: c.speed, pause: c.pause, turn: c.turn, raise: c.raise, hold: c.hold, lower: c.lower, cartwheelSpeed: c.cartwheelSpeed
		};
	},

	play (kind = "opinion") {
		this.playing = true;
		const lock = { lockString: "easter-egg" };
		this.others().forEach((m) => m.hide(300, () => {}, lock));
		this.fig = this.fig || this.build();
		const st = this.stage();
		const act = EggActs.make(kind, st);
		const w = this.config.heightPx * 80 / 116; // the svg's width (viewBox aspect)
		this.fig.layer.style.display = "block";
		const t0 = performance.now();
		const finish = () => {
			this.fig.layer.style.display = "none";
			this.draw([]);
			this.others().forEach((m) => m.show(300, () => {}, lock));
			this.playing = false;
		};
		const step = (now) => {
			const f = act.render((now - t0) / 1000);
			if (f.done) return finish();
			const z = f.zoom || 1;
			// Rotation (flips, sway) about (0, pivot) in figure units; the transform origin is the svg's bottom centre (y = 4).
			const spin = f.rot ? ` translate(0px, ${((f.pivot - 4) * st.u).toFixed(1)}px) rotate(${f.rot.toFixed(2)}deg) translate(0px, ${((4 - f.pivot) * st.u).toFixed(1)}px)` : "";
			this.fig.s.style.transform = `translate(${Math.round(f.x - w / 2)}px, ${Math.round(st.top + (f.y || 0))}px)${spin} scale(${((f.sx ?? 1) * z).toFixed(3)}, ${z})`;
			this.draw(f.prims);
			requestAnimationFrame(step);
		};
		requestAnimationFrame(step);
	}
});
