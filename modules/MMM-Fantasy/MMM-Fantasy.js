/* MMM-Fantasy — this week's fantasy matchup: both scores and projected week finals. Rendering only. */
Module.register("MMM-Fantasy", {
	defaults: {
		leagueId: 153490, // ESPN league id (from the league URL)
		teamId: 31, // your team's id in that league
		season: "auto", // ESPN labels 2026-27 as 2027; "auto" picks it from the date
		fbgmDir: "~/fantasy-basketball-gm", // where scripts/setup-magicmirror.sh puts the model
		pythonBin: "python3",
		winProb: false, // also show a win % (runs a 4000-run simulation each poll: slow on a Pi)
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
		requestTimeout: 3 * 60 * 1000 // the model makes ~10-20 ESPN calls
	},

	start () {
		this.view = null;
		this.sendSocketNotification("FANTASY_INIT", { identifier: this.identifier, config: this.config });
	},

	getStyles () {
		return ["MMM-Fantasy.css"];
	},

	socketNotificationReceived (notification, payload) {
		if (notification !== "FANTASY_DATA" || payload.identifier !== this.identifier) return;
		this.view = payload.view;
		this.updateDom(0);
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
		w.appendChild(this.el("div", "fantasy-title dimmed", `FANTASY${v.week ? ` · WEEK ${v.week}` : ""}${v.stale ? "  ◌ stale" : ""}`));
		if (!v.loaded) return w.appendChild(this.el("div", "fantasy-msg dimmed", v.message)), w;

		const table = this.el("table", "fantasy-table");
		const row = (side, bright) => {
			const tr = this.el("tr", bright ? "bright" : "");
			tr.appendChild(this.el("td", "fantasy-name", side.name));
			tr.appendChild(this.el("td", "fantasy-score", side.score));
			tr.appendChild(this.el("td", "fantasy-proj dimmed", `proj ${side.proj}`));
			table.appendChild(tr);
		};
		row(v.me, v.leading !== false); // brighter side = whoever leads right now (ties: ours)
		row(v.opp, v.leading === false);
		w.appendChild(table);
		const parts = [v.outlook];
		if (v.winProb) parts.push(v.winProb);
		w.appendChild(this.el("div", "fantasy-outlook dimmed", parts.join("  ·  ")));
		return w;
	}
});
