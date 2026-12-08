const path = require("node:path");
const NodeHelper = require("node_helper");
const Log = require("logger");
const { FantasyStore } = require("./lib/store");
const { loadEnv } = require("./lib/env");
const soundsBus = require("../MMM-Sounds/lib/bus");

module.exports = NodeHelper.create({
	start () {
		this.instances = {};
	},

	socketNotificationReceived (notification, payload) {
		if (notification === "FANTASY_DETAIL") return this.detail(payload);
		if (notification !== "FANTASY_INIT") return;
		const { identifier, config } = payload;
		if (this.instances[identifier]) return this.push(identifier);
		// Optional ESPN_S2 / SWID cookies (only if the league is ever made private) come from the repo's gitignored .env.
		const env = { ...process.env, ...loadEnv([path.join(__dirname, "..", "..", ".env")], {}) };
		const store = new FantasyStore(config, { env, cacheFile: path.join(__dirname, "cache", `${identifier}.json`), log: Log });
		this.instances[identifier] = store;
		this.push(identifier); // cached score shows immediately after a reboot
		const tick = async () => {
			try {
				if (store.needsRefresh(new Date())) await store.refresh(new Date());
			} catch (e) {
				Log.error(`[MMM-Fantasy] ${e.stack || e}`);
			}
			this.push(identifier);
		};
		tick();
		setInterval(tick, 30 * 1000); // cheap: decides whether a poll is due, and keeps "stale" current
	},

	/** Matchup panel opened/closed on the mirror: fresh scores if the last run is old, live game status every minute. */
	detail ({ identifier, open, config }) {
		const store = this.instances[identifier];
		if (!store) return;
		clearInterval(this.boardTimers && this.boardTimers[identifier]);
		this.boardTimers = this.boardTimers || {};
		if (!open) return;
		const tick = async () => {
			await store.refreshBoard(new Date());
			this.push(identifier);
		};
		const s = store.state;
		if (!store.running && (!s.lastSuccess || Date.now() - new Date(s.lastSuccess) > config.detailRefreshAfter)) {
			store.refresh(new Date()).then(() => tick()).catch((e) => Log.error(`[MMM-Fantasy] ${e.stack || e}`));
		}
		tick();
		this.boardTimers[identifier] = setInterval(tick, config.boardInterval);
	},

	push (identifier) {
		const store = this.instances[identifier];
		if (!store) return;
		this.sendSocketNotification("FANTASY_DATA", { identifier, view: store.view(new Date()) });
		// Sound cues: each new successful run (never the cached one from before a restart) goes to MMM-Sounds.
		const s = store.state;
		this.lastSound = this.lastSound || {};
		if (this.lastSound[identifier] === undefined) this.lastSound[identifier] = s.lastSuccess;
		if (s.data && s.lastSuccess && s.lastSuccess !== this.lastSound[identifier]) {
			this.lastSound[identifier] = s.lastSuccess;
			soundsBus.emit("fantasy", { week: s.data.week, me: s.data.me.actual, opp: s.data.opp.actual });
		}
	}
});
