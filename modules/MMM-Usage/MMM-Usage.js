/* MMM-Usage — what the mirror's paid APIs have used. A small reading beside the Pi temperature (the limit you are
 * closest to, as a percentage), and a full table in the middle of the screen when opened from the phone or by voice:
 * each service for today, this week, month, year and all time. Claude cost is an estimate from logged token counts. */
Module.register("MMM-Usage", {
	defaults: {
		updateInterval: 60 * 1000,
		warnPct: 80, // the reading turns bright from here
		defaultModel: "claude-sonnet-5-5", // prices log lines written before the answering model was recorded
		paneTop: "33%", // the open table's top edge (the headlines' spot)
		paneWidth: 860
	},

	getStyles () { return ["MMM-Usage.css"]; },

	start () {
		this.view = null;
		this.openUntil = 0;
		this.sendSocketNotification("USAGE_INIT", { updateInterval: this.config.updateInterval, defaultModel: this.config.defaultModel });
	},

	notificationReceived (n, payload) {
		if (n === "CONTROL_SETTINGS" && payload && payload.usage) this.sendSocketNotification("USAGE_SETTINGS", payload.usage);
		else if (n === "USAGE_OPEN") this.open((payload && payload.seconds) || 60);
		else if (n === "USAGE_CLOSE") this.open(0);
	},

	socketNotificationReceived (n, payload) {
		if (n !== "USAGE_DATA") return;
		this.view = payload;
		this.updateDom(0);
	},

	open (seconds) {
		clearTimeout(this.closeTimer);
		this.openUntil = seconds ? Date.now() + seconds * 1000 : 0;
		if (seconds) this.closeTimer = setTimeout(() => this.open(0), seconds * 1000);
		// the table takes the headlines' / photo's spot while it is open (modules have no backgrounds to cover them)
		for (const m of MM.getModules().filter((x) => x.name === "MMM-CenterNews")) {
			if (seconds) m.hide(300, () => {}, { lockString: "usage-open" }); else m.show(300, () => {}, { lockString: "usage-open" });
		}
		document.body.classList.toggle("usage-open", Boolean(seconds)); // MMM-Photo draws outside the regions: see the CSS
		this.updateDom(300);
	},

	el (tag, cls, text, parent) {
		const e = document.createElement(tag);
		if (cls) e.className = cls;
		if (text !== undefined && text !== null) e.textContent = text;
		if (parent) parent.appendChild(e);
		return e;
	},

	bar (pct, parent) {
		const b = this.el("div", "us-bar", null, parent);
		this.el("span", null, null, b).style.width = `${Math.min(100, Math.max(0, pct))}%`;
		return b;
	},

	getDom () {
		const root = this.el("div", "usage");
		const d = this.view;
		const mini = this.el("div", "us-mini", null, root);
		if (!d) return root;
		const top = d.top;
		if (top) {
			mini.classList.toggle("warn", top.pct >= this.config.warnPct);
			this.el("div", "us-name", top.name, mini);
			this.el("div", "us-pct", `${Math.round(top.pct)}%`, mini);
			this.bar(top.pct, mini);
			this.el("div", "us-sub", top.short, mini);
			this.el("div", "us-when", top.when, mini); // when it resets, or the total for a balance that doesn't
		} else { // no limit known yet: this month's estimated Claude spend
			this.el("div", "us-name", "API", mini);
			this.el("div", "us-pct", `$${d.month.toFixed(2)}`, mini);
			this.el("div", "us-sub", "this month", mini);
		}
		if (this.openUntil > Date.now()) root.appendChild(this.pane(d));
		return root;
	},

	pane (d) {
		const p = this.el("div", "us-pane");
		p.style.top = this.config.paneTop;
		p.style.width = `${this.config.paneWidth}px`;
		this.el("div", "us-title dimmed", "API USAGE", p);
		for (const l of d.limits) {
			const row = this.el("div", `us-limit${l.pct >= this.config.warnPct ? " warn" : ""}`, null, p);
			this.el("span", "us-l-name", l.label, row);
			this.bar(l.pct, row);
			this.el("span", "us-l-pct", `${Math.round(l.pct)}%`, row);
			this.el("div", "us-l-text dimmed", l.text, row);
		}
		for (const e of [d.voiceError && `ElevenLabs credits unavailable: ${d.voiceError}`, d.actualError && `Real Claude spend unavailable (${d.actualError}): showing the estimate`]) if (e) this.el("div", "us-note dimmed", e, p);
		const t = this.el("table", "us-table", null, p);
		const head = this.el("tr", null, null, t);
		this.el("th", null, "", head);
		for (const x of d.periods) this.el("th", "dimmed", x.label, head);
		const usd = (v) => (v > 0 && v < 0.01 ? "<$0.01" : `$${v.toFixed(2)}`);
		const num = (v) => Math.round(v).toLocaleString("en-US");
		const rows = [
			["Claude, est. cost", (x) => usd(x.cost)],
			["Claude requests", (x) => num(x.calls)],
			["Web searches", (x) => num(x.searches)],
			["Voice characters", (x) => num(x.chars)],
			["Speech-to-text, min", (x) => (x.stt / 60).toFixed(1)]
		];
		if (d.actual) rows.unshift(["Anthropic bill, all use", (x) => (x.key in d.actual ? usd(d.actual[x.key]) : "–")]);
		for (const [label, f] of rows) {
			const tr = this.el("tr", null, null, t);
			this.el("td", "dimmed", label, tr);
			for (const x of d.periods) this.el("td", null, f(x), tr);
		}
		this.el("div", "us-note dimmed", `${d.estimated ? "Claude credit and budget are estimated from the mirror's own token counts at list prices" : "Claude credit and budget use Anthropic's cost report (UTC days)"}; ElevenLabs credits come from your plan.`, p);
		return p;
	}
});
