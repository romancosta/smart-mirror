/* MMM-TeamDetail — a team's standings, last/next games and rotating headlines, opened from the phone page.
 * Takes over the bottom band while open (the sports rows and fantasy block step aside), closes itself after the
 * time the phone page sends (MMM-Control panelSeconds). Invisible otherwise. Rendering only. */
Module.register("MMM-TeamDetail", {
	defaults: {
		teams: [], // same list as MMM-TeamSchedule (TEAMS in config.js), each with `standings` tables
		timeZone: "America/New_York",
		hideWhileOpen: ["MMM-TeamSchedule", "MMM-Fantasy", "MMM-CenterNews"], // modules that step aside while the panel is up (keeps the middle clear)
		standingsRows: 7, // table rows shown, centred on your team
		fixtureCount: 5, // last N results and next N games
		newsCount: 6, // headlines in the carousel
		newsRotateSeconds: 8,
		newsMaxTeams: 3, // a story tagged with more teams than this counts only if the headline names yours
		showPolls: true, // college football: AP / CFP rank next to the standings
		competitionNames: { "Premier League": "PL", "UEFA Champions League": "UCL", "Carabao Cup": "EFL Cup", "English Carabao Cup": "EFL Cup", "FA Cup": "FA Cup", "Club Friendly": "Friendly" },
		// Shorter competition labels for the narrow fixture columns: [regex, replacement], applied in order.
		labelShort: [["^(NFL|NCAAF) · Week (\\d+)$", "Wk $2"], ["^NBA Cup.*$", "NBA Cup"], [" Championship$", " Champ."], ["^CFP ", ""]],
		refreshAfter: 10 * 60 * 1000, // opening a panel refetches data older than this
		updateInterval: 60 * 60 * 1000, // background refresh of every team (keeps panels instant)
		startDelay: 60 * 1000, // first background refresh after startup
		staleAfter: 3 * 60 * 60 * 1000,
		requestTimeout: 15 * 1000,
		defaultSeconds: 60 // if the open request carries no duration
	},

	start () {
		this.view = null;
		this.newsIndex = 0;
		this.closeTimer = null;
		this.rotateTimer = null;
		this.isOpen = false;
		this.sendSocketNotification("TD_INIT", { identifier: this.identifier, config: this.config });
	},

	getStyles () {
		return ["MMM-TeamDetail.css"];
	},

	notificationReceived (notification, payload) {
		if (notification === "DOM_OBJECTS_CREATED") this.hide(0, () => {}, { lockString: "team-detail" });
		else if (notification === "TEAM_DETAIL_OPEN" && payload) this.open(payload);
		else if (notification === "TEAM_DETAIL_CLOSE") this.close();
	},

	socketNotificationReceived (notification, payload) {
		if (notification !== "TD_VIEW" || payload.identifier !== this.identifier || !this.isOpen) return;
		const sameTeam = this.view && payload.view && this.view.id === payload.view.id;
		this.view = payload.view;
		if (!sameTeam) this.newsIndex = 0;
		this.updateDom(sameTeam ? 0 : 300);
	},

	others () {
		return MM.getModules().filter((m) => this.config.hideWhileOpen.includes(m.name));
	},

	open ({ team, standings, seconds, keepTimer }) {
		const switching = !this.view || String(this.view.id) !== String(team) || this.view.choice !== standings;
		if (switching) this.view = null;
		this.sendSocketNotification("TD_OPEN", { identifier: this.identifier, team: String(team), choice: Number(standings) || 0 });
		if (!this.isOpen) {
			this.isOpen = true;
			this.others().forEach((m) => m.hide(400, () => {}, { lockString: "team-detail" }));
			setTimeout(() => this.show(400, () => {}, { lockString: "team-detail" }), 420);
		}
		clearTimeout(this.closeTimer);
		this.closeTimer = setTimeout(() => this.close(), (Number(seconds) || this.config.defaultSeconds) * 1000);
		clearInterval(this.rotateTimer);
		this.rotateTimer = setInterval(() => this.rotate(), this.config.newsRotateSeconds * 1000);
		if (!keepTimer && switching) this.updateDom(0);
	},

	close () {
		if (!this.isOpen) return;
		this.isOpen = false;
		clearTimeout(this.closeTimer);
		clearInterval(this.rotateTimer);
		this.sendSocketNotification("TD_CLOSE", { identifier: this.identifier });
		this.hide(400, () => {
			this.others().forEach((m) => m.show(400, () => {}, { lockString: "team-detail" }));
		}, { lockString: "team-detail" });
	},

	/** Carousel: swap only the headline text (no full redraw). */
	rotate () {
		const items = (this.view && this.view.news) || [];
		if (items.length < 2) return;
		this.newsIndex = (this.newsIndex + 1) % items.length;
		const h = document.getElementById(`${this.identifier}-headline`);
		const a = document.getElementById(`${this.identifier}-age`);
		if (!h || !a) return;
		h.style.opacity = 0;
		setTimeout(() => {
			h.textContent = items[this.newsIndex].headline;
			a.textContent = `${items[this.newsIndex].age}  ·  ${this.newsIndex + 1}/${items.length}`;
			h.style.opacity = 1;
		}, 400);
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
		if (text !== undefined && text !== null) e.textContent = text;
		return e;
	},

	getDom () {
		const w = this.el("div", "td");
		const v = this.view;
		if (!this.isOpen) return w;
		if (!v) return w.appendChild(this.el("div", "td-msg dimmed", "Loading…")), w;

		const head = this.el("div", "td-head");
		head.appendChild(this.el("span", "td-name bright", v.name.toUpperCase()));
		w.appendChild(head);
		// Out of date: everything but this line is faded (shared look, config/custom.css).
		if (v.stale && v.staleText && v.loaded) {
			w.classList.add("mm-stale");
			this.markStale(head);
			w.appendChild(this.el("div", "mm-stale-tag", `* ${v.staleText}`));
		}
		if (v.summary) w.appendChild(this.el("div", "td-summary", v.summary));

		// Standings
		if (v.table) {
			const t = this.el("table", "td-table");
			const hr = this.el("tr", "td-th dimmed");
			hr.appendChild(this.el("td", "td-pos", "#"));
			hr.appendChild(this.el("td", "td-team", v.table.label));
			for (const c of v.table.columns) hr.appendChild(this.el("td", "td-num", c));
			t.appendChild(hr);
			for (const r of v.table.rows) {
				const tr = this.el("tr", r.us ? "td-us bright" : "");
				tr.appendChild(this.el("td", "td-pos", String(r.pos)));
				tr.appendChild(this.el("td", "td-team", r.name));
				for (const c of r.cells) tr.appendChild(this.el("td", "td-num", c));
				t.appendChild(tr);
			}
			w.appendChild(t);
		} else {
			w.appendChild(this.el("div", "td-msg dimmed", v.tableMessage || "Standings unavailable"));
		}

		// Last N | Next N
		const cols = this.el("div", "td-cols");
		const list = (title, rows, render, empty) => {
			const col = this.el("div", "td-col");
			col.appendChild(this.el("div", "td-sub dimmed", title));
			const t = this.el("table", "td-games");
			for (const r of rows) t.appendChild(render(r));
			col.appendChild(t);
			if (!rows.length && empty) col.appendChild(this.el("div", "td-msg dimmed", empty));
			return col;
		};
		cols.appendChild(list(`LAST ${this.config.fixtureCount}`, v.last || [], (r) => {
			const tr = this.el("tr");
			tr.appendChild(this.el("td", `td-res ${r.result === "W" ? "bright" : "dimmed"}`, r.result));
			tr.appendChild(this.el("td", "td-score", r.score));
			tr.appendChild(this.el("td", "td-opp", r.opponent));
			tr.appendChild(this.el("td", "td-comp dimmed", r.competition));
			return tr;
		}, "No recent games"));
		cols.appendChild(list(`NEXT ${this.config.fixtureCount}`, v.next || [], (r) => {
			const tr = this.el("tr", r.live ? "bright" : "");
			tr.appendChild(this.el("td", "td-when", r.when));
			tr.appendChild(this.el("td", "td-opp", r.opponent));
			tr.appendChild(this.el("td", "td-comp dimmed", r.competition));
			return tr;
		}, v.message));
		w.appendChild(cols);

		// Headline carousel
		const items = v.news || [];
		const n = this.el("div", "td-news");
		n.appendChild(this.el("div", "td-sub dimmed", "HEADLINES"));
		if (items.length) {
			const i = this.newsIndex % items.length;
			const h = this.el("div", "td-headline", items[i].headline); h.id = `${this.identifier}-headline`;
			const a = this.el("div", "td-age dimmed", `${items[i].age}  ·  ${i + 1}/${items.length}`); a.id = `${this.identifier}-age`;
			n.appendChild(h); n.appendChild(a);
		} else {
			n.appendChild(this.el("div", "td-msg dimmed", "No recent headlines"));
		}
		w.appendChild(n);
		return w;
	}
});
