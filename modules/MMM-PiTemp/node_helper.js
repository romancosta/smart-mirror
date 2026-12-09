/* Reads the CPU temperature every updateInterval (default 15 s) and pushes it to the screen. */
const NodeHelper = require("node_helper");
const Log = require("logger");
const { TempReader, DEFAULT_FILE } = require("./lib/temp");

module.exports = NodeHelper.create({
	start () {
		this.timer = null;
	},

	socketNotificationReceived (notification, config) {
		if (notification !== "PITEMP_INIT") return;
		if (this.timer) return this.push(); // browser reload: resend right away
		this.cfg = config;
		this.reader = new TempReader({ file: config.tempFile || DEFAULT_FILE });
		const tick = () => {
			const before = this.reader.error;
			this.reader.read();
			if (this.reader.error && this.reader.error !== before) Log.warn(`[MMM-PiTemp] can't read ${this.reader.file}: ${this.reader.error}`);
			this.push();
		};
		tick();
		this.timer = setInterval(tick, Math.max(5000, config.updateInterval));
	},

	push () {
		this.sendSocketNotification("PITEMP_DATA", this.reader.view(this.cfg.updateInterval * 3));
	}
});
