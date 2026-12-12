/* Re-reads the usage log every minute (only the new lines); the ElevenLabs credit count and, with an admin key,
 * Anthropic's cost report every 15 minutes. */
const NodeHelper = require("node_helper");
const Log = require("logger");
const { shared } = require("./lib/tracker");

module.exports = NodeHelper.create({
	start () {
		this.settings = {};
		this.timer = null;
	},

	socketNotificationReceived (notification, payload) {
		if (notification === "USAGE_SETTINGS") {
			this.settings = payload || {};
			return this.tick();
		}
		if (notification !== "USAGE_INIT") return;
		this.tracker = shared({ defaultModel: payload.defaultModel, log: Log });
		if (!this.timer) this.timer = setInterval(() => this.tick(), Math.max(30000, payload.updateInterval));
		this.tick();
	},

	async tick () {
		if (!this.tracker) return;
		try {
			this.tracker.readLog();
			await Promise.all([this.tracker.refreshVoice(), this.tracker.refreshActual(this.settings)]);
		} catch (e) { Log.warn(`[MMM-Usage] ${e.message}`); }
		this.push();
	},

	push () {
		if (this.tracker) this.sendSocketNotification("USAGE_DATA", this.tracker.summary(this.settings));
	}
});
