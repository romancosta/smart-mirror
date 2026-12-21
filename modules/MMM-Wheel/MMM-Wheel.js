/* MMM-Wheel — a prize wheel of "I Think You Should Leave" sketches, brought up from the phone page (Fun tab) or by
 * voice ("Hey Mirror, spin the wheel"). No screen position: like MMM-Photo it measures the empty band between the top
 * widgets and the sports rows and sits in it, with the result under the wheel. The phone page's server picks the
 * sketch (so the voice assistant can announce it); this module only animates the wheel to it. The wheel is drawn once
 * per change onto a canvas and turned with a CSS transform, so a spin costs the Pi almost nothing. */
Module.register("MMM-Wheel", {
	defaults: {
		maxSize: 820, // px, the wheel's diameter at most
		minSize: 360, // px; less room than this (a team panel is open) → hidden until there's room again
		cardHeight: 230, // px kept under the wheel for the result
		margin: 30, // px kept clear above and below
		hide: ["MMM-CenterNews"], // modules put away while the wheel is up
		colors: { 1: ["#e0493a", "#b83326"], 2: ["#e8aa33", "#c98d1c"], 3: ["#1a9a8b", "#12766a"] } // per season, alternating shades
	},

	getStyles () { return ["MMM-Wheel.css"]; },
	getScripts () { return [this.file("sketches.js")]; },

	start () {
		this.ids = [];
		this.last = null;
		this.rot = 0; // degrees, cumulative: the canvas keeps turning the same way
		this.spinning = false;
		this.landed = null; // highlighted after a spin stops
	},

	notificationReceived (n, payload) {
		if (n === "DOM_OBJECTS_CREATED") this.build();
		else if (n === "WHEEL_VIEW" && payload) this.view(payload);
	},

	el (tag, cls, parent) {
		const e = document.createElement(tag);
		if (cls) e.className = cls;
		if (parent) parent.appendChild(e);
		return e;
	},

	build () {
		if (this.root) return;
		this.root = this.el("div", "mm-wheel", document.body);
		this.disc = this.el("div", "mw-disc", this.root);
		this.canvas = this.el("canvas", "mw-canvas", this.disc);
		const ptr = this.el("div", "mw-pointer", this.disc);
		ptr.innerHTML = '<svg viewBox="0 0 34 44"><path d="M17 44 2 6a16 16 0 0 1 30 0Z" fill="#f4efe8"/><circle cx="17" cy="14" r="5" fill="#111"/></svg>';
		const hub = this.el("div", "mw-hub", this.disc);
		hub.innerHTML = "I think<br>you should<br>leave";
		this.card = this.el("div", "mw-card", this.root);
		this.cardKicker = this.el("div", "mw-kicker", this.card);
		this.cardName = this.el("div", "mw-name", this.card);
		this.cardEp = this.el("div", "mw-ep", this.card);
		const later = () => { clearTimeout(this.fitTimer); this.fitTimer = setTimeout(() => this.fit(), 300); };
		this.ro = new ResizeObserver(later);
		for (const r of document.querySelectorAll(".region.top .container, .region.upper.third .container, .region.bottom.bar .container")) this.ro.observe(r);
		window.addEventListener("resize", later);
		if (document.fonts) document.fonts.ready.then(() => this.draw());
		if (this.pending) this.view(this.pending);
	},

	sketch (id) { return window.WHEEL_SKETCHES ? window.WHEEL_SKETCHES.byId(id) : null; },

	/** {open, ids, last, closeMs, spin?: {pick, delayMs, ms}} from the phone page's server. */
	view (v) {
		if (!this.root) { this.pending = v; return; }
		clearTimeout(this.closeTimer);
		if (!v.open) { this.close(); return; }
		const ids = Array.isArray(v.ids) ? v.ids.filter((id) => this.sketch(id)) : [];
		if (!this.spinning || v.spin) {
			this.ids = ids;
			this.last = this.sketch(v.last) ? v.last : null;
			this.landed = v.spin ? null : this.last;
			if (!this.isOpen) this.open();
			this.fit();
			this.draw();
			this.showCard(v.spin ? null : this.last);
		}
		if (v.spin && this.ids.includes(v.spin.pick)) this.spin(v.spin);
		if (v.closeMs > 0) this.closeTimer = setTimeout(() => this.close(), v.closeMs);
	},

	open () {
		this.isOpen = true;
		this.toggleOthers(true);
		document.body.classList.add("wheel-open"); // MMM-Photo draws outside the regions: see the CSS
		requestAnimationFrame(() => this.root.classList.add("show"));
	},

	close () {
		if (!this.root || !this.isOpen) return;
		this.isOpen = false;
		clearTimeout(this.spinTimer); clearTimeout(this.landTimer);
		this.spinning = false;
		this.root.classList.remove("show");
		document.body.classList.remove("wheel-open");
		this.toggleOthers(false);
	},

	toggleOthers (hide) {
		for (const m of MM.getModules().filter((x) => this.config.hide.includes(x.name))) {
			if (hide) m.hide(300, () => {}, { lockString: "wheel-open" }); else m.show(300, () => {}, { lockString: "wheel-open" });
		}
	},

	/** Turns the disc so the picked sketch stops under the pointer (somewhere inside its slice, not dead centre). */
	spin ({ pick, delayMs, ms }) {
		const n = this.ids.length;
		const a = 360 / n;
		const i = this.ids.indexOf(pick);
		const jitter = (Math.random() - 0.5) * a * 0.6;
		const target = (((-(i + 0.5) * a + jitter) % 360) + 360) % 360;
		const now = ((this.rot % 360) + 360) % 360;
		this.rot += ((target - now + 360) % 360) + 360 * (5 + Math.floor(Math.random() * 3));
		this.spinning = true;
		this.cardKicker.textContent = "";
		this.cardName.textContent = "Spinning…";
		this.cardEp.textContent = "";
		this.card.classList.add("spinning");
		this.card.classList.remove("pop");
		clearTimeout(this.spinTimer); clearTimeout(this.landTimer);
		this.spinTimer = setTimeout(() => {
			this.canvas.style.transition = `transform ${ms}ms cubic-bezier(0.12, 0.72, 0.16, 1)`;
			this.canvas.style.transform = `rotate(${this.rot}deg)`;
		}, Math.max(0, delayMs || 0));
		this.landTimer = setTimeout(() => this.land(pick), (delayMs || 0) + ms);
	},

	land (id) {
		this.spinning = false;
		this.landed = id;
		this.last = id;
		this.draw();
		this.showCard(id);
		this.card.classList.add("pop");
	},

	showCard (id) {
		const s = this.sketch(id);
		this.card.classList.remove("spinning");
		this.card.style.setProperty("--season", s ? this.config.colors[s.season][0] : "#444");
		if (!s) {
			this.cardKicker.textContent = `${this.ids.length} sketches on the wheel`;
			this.cardName.textContent = "Spin it.";
			this.cardEp.textContent = "Say \u201cHey Mirror, spin the wheel\u201d";
			return;
		}
		this.cardKicker.textContent = `Season ${s.season} \u00b7 Episode ${s.episode}`;
		this.cardName.textContent = s.name;
		this.cardEp.textContent = `\u201c${s.title}\u201d`;
	},

	/** The free band: below the lowest visible top widget, above the highest visible bottom one (screen px). */
	band () {
		const visible = (sel) => [...document.querySelectorAll(sel)].map((e) => e.getBoundingClientRect()).filter((r) => r.height > 0);
		const tops = visible(".region.top .module:not(.hidden), .region.upper.third .module:not(.hidden)").filter((r) => r.height < window.innerHeight / 2);
		const bottoms = visible(".region.bottom.bar .module:not(.hidden)");
		const top = Math.max(0, ...tops.map((r) => r.bottom));
		const bottom = Math.min(window.innerHeight, ...bottoms.map((r) => r.top));
		return { top: top + this.config.margin, bottom: bottom - this.config.margin };
	},

	fit () {
		if (!this.root) return;
		const c = this.config;
		const { top, bottom } = this.band();
		const size = Math.min(c.maxSize, bottom - top - c.cardHeight, window.innerWidth - 2 * c.margin);
		this.root.classList.toggle("no-room", size < c.minSize);
		if (size < c.minSize) return;
		const used = size + c.cardHeight;
		Object.assign(this.root.style, { width: `${size}px`, left: `${Math.round((window.innerWidth - size) / 2)}px`, top: `${Math.round(top + (bottom - top - used) / 2)}px` });
		this.disc.style.height = `${size}px`;
		this.card.style.height = `${c.cardHeight}px`;
		if (this.size !== size) { this.size = size; this.draw(); }
	},

	/** Draws the wheel at rotation 0 (the CSS transform turns it). The landed slice is drawn light. */
	draw () {
		if (!this.root || !this.size) return;
		const dpr = window.devicePixelRatio || 1;
		const W = Math.round(this.size * dpr);
		const cv = this.canvas;
		if (cv.width !== W) { cv.width = W; cv.height = W; }
		const g = cv.getContext("2d");
		const c = W / 2;
		const R = c * 0.97;
		const Ri = R * 0.93;
		g.clearRect(0, 0, W, W);
		g.beginPath(); g.arc(c, c, R, 0, 2 * Math.PI); g.fillStyle = "#151210"; g.fill();
		const list = this.ids.map((id) => this.sketch(id));
		const n = list.length;
		if (n) {
			const a = 2 * Math.PI / n;
			const fs = Math.min(22 * dpr, Ri * a * 0.6);
			list.forEach((s, i) => {
				const a0 = i * a - Math.PI / 2;
				const hit = this.landed === s.id && !this.spinning;
				g.beginPath(); g.moveTo(c, c); g.arc(c, c, Ri, a0, a0 + a); g.closePath();
				g.fillStyle = hit ? "#f4efe8" : this.config.colors[s.season][i % 2];
				g.fill();
				if (n > 1) { g.strokeStyle = "rgba(0,0,0,.3)"; g.lineWidth = dpr; g.stroke(); }
				if (fs < 8 * dpr) return; // too thin to label
				g.save();
				g.translate(c, c); g.rotate(a0 + a / 2);
				g.fillStyle = hit || s.season === 2 ? "#1b1513" : "#fff";
				g.font = `600 ${fs}px "Roboto Condensed", sans-serif`;
				g.textAlign = "right"; g.textBaseline = "middle";
				let t = s.name;
				const max = Ri * 0.6;
				while (g.measureText(t).width > max && t.length > 4) t = t.slice(0, -2);
				if (t !== s.name) t = `${t.trimEnd()}\u2026`;
				g.fillText(t, Ri - 10 * dpr, 0);
				g.restore();
			});
		}
		for (let i = 0; i < 36; i++) { // rim lights
			const b = i * Math.PI / 18;
			g.beginPath(); g.arc(c + Math.cos(b) * R * 0.965, c + Math.sin(b) * R * 0.965, R * 0.012, 0, 2 * Math.PI);
			g.fillStyle = i % 2 ? "#e8aa33" : "#f4efe8"; g.fill();
		}
	}
});
