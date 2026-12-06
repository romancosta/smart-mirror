/* Server side: polls the feeds only while the widget is switched on (phone page), keeps last-good items on disk. */
const path = require("node:path");
const NodeHelper = require("node_helper");
const Log = require("logger");
const { NewsStore } = require("./lib/store");

module.exports = NodeHelper.create({
	start () {
		this.inst = {};
	},

	socketNotificationReceived (notification, payload) {
		const { identifier } = payload || {};
		if (notification === "NEWS_INIT") {
			if (!this.inst[identifier]) {
				this.inst[identifier] = { store: new NewsStore(payload.config, { cacheFile: path.join(__dirname, "cache", `${identifier}.json`), log: Log }), timer: null, enabled: false };
			}
			return;
		}
		const inst = this.inst[identifier];
		if (inst && notification === "NEWS_HIDE") {
			inst.store.setHidden(payload.hide);
			this.push(identifier);
			return;
		}
		if (!inst || notification !== "NEWS_ENABLE") return;
		inst.enabled = payload.enabled === true;
		clearInterval(inst.timer);
		inst.timer = null;
		if (!inst.enabled) return;
		this.push(identifier); // last good list right away
		const tick = async () => {
			if (inst.store.needsRefresh(new Date())) {
				try { await inst.store.refresh(new Date()); } catch (e) { Log.error(`[MMM-CenterNews] ${e.stack || e}`); }
			}
			this.push(identifier);
		};
		tick();
		inst.timer = setInterval(tick, 60 * 1000); // cheap check; fetches only every updateInterval
	},

	push (identifier) {
		const inst = this.inst[identifier];
		if (inst && inst.enabled) this.sendSocketNotification("NEWS_VIEW", { identifier, view: inst.store.view(new Date()) });
	}
});
