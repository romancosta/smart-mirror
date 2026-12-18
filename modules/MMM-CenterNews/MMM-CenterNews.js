/* MMM-CenterNews — the day's biggest stories from center-rated outlets, ranked by how many outlets cover them.
 * Off by default; switched on/off from the phone page (MMM-Control settings). Rendering only. */
Module.register("MMM-CenterNews", {
	defaults: {
		feeds: [], // [{name, url, sports?, local?, rankOnly?, onlyCategories?, skipCategories?, maxAgeHours?}] — set in config.js
		count: 6, // stories shown
		maxSports: 2, // sports stories (always after the news)
		localSlots: 1, // keep room for the top South Florida story
		maxLocal: 2,
		maxAgeHours: 24,
		updateInterval: 15 * 60 * 1000, // only while switched on
		staleAfter: 60 * 60 * 1000,
		requestTimeout: 15 * 1000,
		timeZone: "America/New_York",
		showSourceCount: true,
		hideTopics: [], // [{name, pattern (regex string), unlessSources?, newsOnly?}] — set in config.js
		sportsInterests: [], // sports stories must mention one of these (or a followed team); empty = any sports story
		followedTeams: [], // sports stories about these, covered by teamMinSources+ outlets, lead the sports section
		teamMinSources: 2,
		teamSlots: 1, // how many of the sports slots a followed-team story can take ahead of the rest
		userAgent: "MagicMirror-CenterNews/1.0 (home mirror; RSS reader)"
	},

	start () {
		this.view = null;
		this.enabled = false;
		this.sendSocketNotification("NEWS_INIT", { identifier: this.identifier, config: this.config });
	},

	getStyles () {
		return ["MMM-CenterNews.css"];
	},

	notificationReceived (notification, payload) {
		if (notification === "DOM_OBJECTS_CREATED" && !this.enabled) this.hide(0, () => {}, { lockString: "news-off" });
		if (notification !== "CONTROL_SETTINGS" || !payload || !payload.news) return;
		const hide = JSON.stringify(payload.news.hide || []);
		if (hide !== this.hidden) {
			this.hidden = hide;
			this.sendSocketNotification("NEWS_HIDE", { identifier: this.identifier, hide: payload.news.hide || [] });
		}
		const on = payload.news.enabled === true;
		if (on === this.enabled) return;
		this.enabled = on;
		this.sendSocketNotification("NEWS_ENABLE", { identifier: this.identifier, enabled: on });
		if (on) this.show(600, () => {}, { lockString: "news-off" }); else this.hide(600, () => {}, { lockString: "news-off" });
	},

	socketNotificationReceived (notification, payload) {
		if (notification !== "NEWS_VIEW" || payload.identifier !== this.identifier) return;
		const changed = JSON.stringify(payload.view) !== JSON.stringify(this.view);
		this.view = payload.view;
		if (changed) this.updateDom(this.view && this.view.loaded ? 800 : 0);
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
		const w = this.el("div", "cnews");
		const v = this.view;
		if (!this.enabled) return w;
		w.appendChild(this.el("div", "cnews-title dimmed", "TOP STORIES"));
		if (!v || v.message) return w.appendChild(this.el("div", "cnews-msg dimmed", v ? v.message : "Loading headlines…")), w;
		// Out of date: everything but this line is faded (shared look, config/custom.css).
		if (v.stale && v.staleText) {
			w.classList.add("mm-stale");
			this.markStale(w.querySelector(".cnews-title"));
			w.appendChild(this.el("div", "mm-stale-tag", `* ${v.staleText}`));
		}
		for (const s of v.stories) {
			const item = this.el("div", `cnews-item${s.sports ? " sports" : ""}`);
			item.appendChild(this.el("div", "cnews-headline", s.headline));
			const tags = [s.sports ? "SPORTS" : s.local ? "LOCAL" : null, s.source, this.config.showSourceCount && s.sources > 1 ? `${s.sources} sources` : null].filter(Boolean);
			item.appendChild(this.el("div", "cnews-meta dimmed", tags.join("  ·  ")));
			w.appendChild(item);
		}
		return w;
	}
});
