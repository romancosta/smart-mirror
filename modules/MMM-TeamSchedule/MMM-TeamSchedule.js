/* MMM-TeamSchedule — last result + next game per team (ESPN). Front end only renders; see node_helper.js. */
Module.register("MMM-TeamSchedule", {
	defaults: {
		teams: [], // [{name, sport, league, id, includeFriendlies?, opponentName?, competition?, seasonTypes?}]
		timeZone: "America/New_York",
		updateInterval: 15 * 60 * 1000, // normal polling
		liveUpdateInterval: 2 * 60 * 1000, // while a game is live or within liveWindow of kickoff
		liveWindow: 30 * 60 * 1000,
		staleAfter: 60 * 60 * 1000, // mark data stale if no successful fetch for this long
		requestTimeout: 15 * 1000,
		apiBase: "https://site.api.espn.com/apis/site/v2/sports",
		opponentName: "shortDisplayName", // or displayName | location | abbreviation
		hideOffseason: true, // hide a team once its season is over (the phone page's switch overrides this)
		offseasonLeadDays: 7, // …until this many days before its next game
		showCompetition: true,
		showLastDate: true,
		competitionNames: {}, // optional renames, e.g. {"UEFA Champions League": "UCL"}
		labelReplacements: undefined // [[regex, replacement], ...]; undefined = built-in defaults
	},

	start () {
		this.rows = null;
		this.hideOffseason = this.config.hideOffseason;
		this.sendSocketNotification("TS_INIT", { identifier: this.identifier, config: this.config });
	},

	getStyles () {
		return ["MMM-TeamSchedule.css"];
	},

	notificationReceived (notification, payload) {
		if (notification !== "CONTROL_SETTINGS" || !payload || !payload.sports) return;
		const hide = payload.sports.hideOffseason ?? this.config.hideOffseason;
		if (hide === this.hideOffseason) return;
		this.hideOffseason = hide;
		this.updateDom(0);
	},

	socketNotificationReceived (notification, payload) {
		if (notification !== "TS_DATA" || payload.identifier !== this.identifier) return;
		this.rows = payload.rows;
		this.updateDom(0);
	},

	cell (tr, text, cls) {
		const td = document.createElement("td");
		td.className = cls || "";
		td.textContent = text || "";
		tr.appendChild(td);
		return td;
	},

	getDom () {
		const wrapper = document.createElement("div");
		wrapper.className = "ts";
		if (!this.rows) {
			wrapper.innerHTML = "<span class=\"dimmed small\">Loading sports…</span>";
			return wrapper;
		}
		const rows = this.hideOffseason ? this.rows.filter((r) => !r.offseason) : this.rows;
		const table = document.createElement("table");
		table.className = "ts-table";
		for (const r of rows) {
			const fade = r.stale && r.staleText ? " mm-stale-row" : ""; // old data shown faded (shared look, config/custom.css)
			// Line 1: team name + last result (or live score)
			const tr1 = document.createElement("tr");
			tr1.className = `ts-row ts-first${fade}`;
			const nameCell = this.cell(tr1, r.name.toUpperCase(), `ts-team bright${fade ? " mm-stale-keep" : ""}`);
			if (fade) {
				const m = document.createElement("span");
				m.className = "mm-stale-mark";
				m.textContent = "*";
				nameCell.appendChild(m);
			}
			if (r.live) {
				this.cell(tr1, "LIVE", "ts-result bright");
				this.cell(tr1, `${r.live.score}  ${r.live.opponent}`, "ts-main bright");
				this.cell(tr1, r.live.detail, "ts-when");
				this.cell(tr1, this.config.showCompetition ? r.live.competition : "", "ts-comp dimmed");
			} else if (r.last) {
				this.cell(tr1, r.last.result, `ts-result ${r.last.result === "W" ? "bright" : "normal"}`);
				this.cell(tr1, `${r.last.score}  ${r.last.opponent}`, "ts-main");
				this.cell(tr1, this.config.showLastDate ? r.last.when : "", "ts-when dimmed");
				this.cell(tr1, this.config.showCompetition ? r.last.competition : "", "ts-comp dimmed");
			} else {
				this.cell(tr1, "", "ts-result");
				const td = this.cell(tr1, r.message || "", "ts-main dimmed");
				td.colSpan = 3;
			}
			table.appendChild(tr1);

			// Line 2: next game, or an off-season message
			const tr2 = document.createElement("tr");
			tr2.className = `ts-row ts-second${fade}`;
			this.cell(tr2, "", "ts-team ts-stale xsmall dimmed");
			if (r.next) {
				this.cell(tr2, "next", "ts-result dimmed");
				this.cell(tr2, r.next.opponent, "ts-main");
				this.cell(tr2, r.next.when, "ts-when");
				this.cell(tr2, this.config.showCompetition ? r.next.competition : "", "ts-comp dimmed");
			} else {
				this.cell(tr2, "", "ts-result");
				const td = this.cell(tr2, r.last || r.live ? r.message || "" : "", "ts-main dimmed");
				td.colSpan = 3;
			}
			table.appendChild(tr2);
		}
		wrapper.appendChild(table);
		const stale = rows.filter((r) => r.stale && r.staleText);
		if (stale.length) {
			const tag = document.createElement("div");
			tag.className = "mm-stale-tag";
			tag.textContent = `* ${stale.length < rows.length ? `${stale.map((r) => r.name).join(", ")}: ` : ""}${stale[0].staleText}`;
			wrapper.appendChild(tag);
		}
		return wrapper;
	}
});
