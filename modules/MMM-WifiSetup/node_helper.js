const NodeHelper = require("node_helper");
const { readState, view } = require("./lib/state");

module.exports = NodeHelper.create({
	start () {
		this.timers = {};
		this.last = {};
	},

	socketNotificationReceived (notification, payload) {
		if (notification !== "WIFI_INIT") return;
		const { identifier, config } = payload;
		if (this.timers[identifier]) { this.push(identifier, config, true); return; }
		const tick = () => this.push(identifier, config, false);
		this.timers[identifier] = setInterval(tick, config.pollInterval);
		this.push(identifier, config, true);
	},

	push (identifier, config, force) {
		const v = view(readState(config.stateFile), { showPassword: config.showPassword });
		const key = JSON.stringify(v);
		if (!force && key === this.last[identifier]) return; // only talk to the browser on changes
		this.last[identifier] = key;
		this.sendSocketNotification("WIFI_VIEW", { identifier, view: v });
	}
});
