/* MMM-Fantasy — this week's fantasy matchup: both scores, records and projected week finals. Rendering only.
 * Opened from the phone page, it expands into the matchup panel (today's games for both sides) and closes itself. */
Module.register("MMM-Fantasy", {
	defaults: {
		leagueId: 153490, // ESPN league id (from the league URL)
		teamId: 31, // your team's id in that league
		season: "auto", // ESPN labels 2026-27 as 2027; "auto" picks it from the date
		fbgmDir: "~/fantasy-basketball-gm", // where scripts/setup-magicmirror.sh puts the model
		pythonBin: "python3",
		winProb: true, // show the model's win probability (a 4000-run simulation, ~0.2 s); false = projected margin instead
		timeZone: "America/New_York",
		// Poll windows (start day of an overnight window decides its days; Sun=0). Outside them the last result stays up.
		windows: [
			{ days: [1, 2, 3, 4, 5], start: "19:00", end: "01:00" },
			{ days: [0, 6], start: "12:00", end: "01:00" }
		],
		tailMinutes: 15, // keep polling this long after a window closes, to catch the final scores
		updateInterval: 10 * 60 * 1000, // inside a window
		idleInterval: 2 * 60 * 60 * 1000, // outside windows (picks up the Monday rollover)
		retryInterval: 5 * 60 * 1000, // after a failed attempt
		staleFactor: 3, // stale after this many missed intervals
		requestTimeout: 6 * 60 * 1000, // first run after install downloads game logs (can take minutes); later runs ~10 s
		// Matchup panel (opened from the phone page)
		hideWhileOpen: ["MMM-TeamSchedule", "MMM-CenterNews"], // step aside while the panel is up
		defaultSeconds: 60, // the phone page sends its own panelSeconds
		detailRefreshAfter: 2 * 60 * 1000, // on open, re-run the matchup if the last run is older than this
		boardInterval: 60 * 1000 // live NBA game status while open
	},

	start () {
		this.view = null;
		this.isOpen = false;
		this.sendSocketNotification("FANTASY_INIT", { identifier: this.identifier, config: this.config });
	},

	getStyles () {
		return ["MMM-Fantasy.css"];
	},

	notificationReceived (notification, payload) {
		if (notification === "FANTASY_DETAIL_OPEN") this.open(payload || {});
		else if (notification === "FANTASY_DETAIL_CLOSE" || notification === "TEAM_DETAIL_OPEN") this.close();
	},

	others () {
		return MM.getModules().filter((m) => this.config.hideWhileOpen.includes(m.name));
	},

	open ({ seconds }) {
		this.sendNotification("TEAM_DETAIL_CLOSE"); // one panel at a time
		if (!this.isOpen) {
			this.isOpen = true;
			this.others().forEach((m) => m.hide(400, () => {}, { lockString: "fantasy-detail" }));
			this.sendSocketNotification("FANTASY_DETAIL", { identifier: this.identifier, open: true, config: this.config });
			this.updateDom(400);
		}
		clearTimeout(this.closeTimer);
		this.closeTimer = setTimeout(() => this.close(), (Number(seconds) || this.config.defaultSeconds) * 1000);
	},

	close () {
		if (!this.isOpen) return;
		this.isOpen = false;
		clearTimeout(this.closeTimer);
		this.sendSocketNotification("FANTASY_DETAIL", { identifier: this.identifier, open: false });
		this.updateDom(400);
		setTimeout(() => this.others().forEach((m) => m.show(400, () => {}, { lockString: "fantasy-detail" })), 450);
	},

	socketNotificationReceived (notification, payload) {
		if (notification !== "FANTASY_DATA" || payload.identifier !== this.identifier) return;
		this.view = payload.view;
		this.updateDom(0);
	},

	/** Out of date: keep this title bright and add the asterisk the footnote explains (shared look, config/custom.css). */
	markStale (title) {
		if (!title) return;
		title.classList.add("mm-stale-keep");
		const m = document.createElement("span");
		m.className = "mm-stale-mark";
		m.textContent = "*";
		title.appendChild(m);
	},

	el (tag, cls, text) {
		const e = document.createElement(tag);
		if (cls) e.className = cls;
		if (text !== undefined) e.textContent = text;
		return e;
	},

	getDom () {
		const w = this.el("div", "fantasy");
		const v = this.view;
		if (!v) return w.appendChild(this.el("span", "dimmed small", "Loading fantasy…")), w;
		w.appendChild(this.el("div", "fantasy-title dimmed", `FANTASY${v.week ? ` · WEEK ${v.week}` : ""}`));
		if (!v.loaded) return w.appendChild(this.el("div", "fantasy-msg dimmed", v.message)), w;
		// Out of date: everything but this line is faded (shared look, config/custom.css).
		if (v.stale && v.staleText) {
			w.classList.add("mm-stale");
			this.markStale(w.querySelector(".fantasy-title"));
			w.appendChild(this.el("div", "mm-stale-tag", `* ${v.staleText}`));
		}

		const table = this.el("table", "fantasy-table");
		const row = (side, bright) => {
			const tr = this.el("tr", bright ? "bright" : "");
			const name = this.el("td", "fantasy-name");
			name.appendChild(this.el("span", "fantasy-team", side.name));
			if (side.record) name.appendChild(this.el("span", "fantasy-rec", side.record));
			tr.appendChild(name);
			tr.appendChild(this.el("td", "fantasy-score", side.score));
			tr.appendChild(this.el("td", "fantasy-proj dimmed", `proj ${side.proj}`));
			table.appendChild(tr);
		};
		row(v.me, v.leading !== false); // brighter side = whoever leads right now (ties: ours)
		row(v.opp, v.leading === false);
		w.appendChild(table);
		w.appendChild(this.el("div", "fantasy-outlook dimmed", v.outlook));
		if (this.isOpen) w.appendChild(this.panelDom(v.panel));
		return w;
	},

	/** Both sides' players with a game today: name, opponent, game status, fantasy points. Bench players dimmed. */
	panelDom (p) {
		const box = this.el("div", "fantasy-panel");
		if (!p || p.message) return box.appendChild(this.el("div", "fantasy-msg dimmed", p ? p.message : "Loading…")), box;
		const cols = this.el("div", "fantasy-cols");
		for (const side of [p.me, p.opp]) {
			const col = this.el("div", "fantasy-col");
			const head = this.el("div", "fantasy-sub dimmed", `${p.day}  ·  ${side.name}`);
			col.appendChild(head);
			if (side.today !== null) col.appendChild(this.el("div", "fantasy-today", `${side.today} pts`));
			if (!side.rows.length) col.appendChild(this.el("div", "fantasy-msg dimmed", "No games"));
			const t = this.el("table", "fantasy-games");
			for (const r of side.rows) {
				const tr = this.el("tr", `${r.bench ? "bench" : ""}${r.live ? " live" : ""}`);
				const name = this.el("td", "fg-name", r.name);
				if (r.injury) name.appendChild(this.el("span", "fg-inj", ` ${r.injury}`));
				tr.appendChild(name);
				tr.appendChild(this.el("td", "fg-opp", r.matchup));
				tr.appendChild(this.el("td", "fg-status", r.bench ? `BN · ${r.status}` : r.status));
				tr.appendChild(this.el("td", "fg-pts", r.pts));
				t.appendChild(tr);
			}
			col.appendChild(t);
			cols.appendChild(col);
		}
		box.appendChild(cols);
		return box;
	}
});
