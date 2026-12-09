/* Starts the voice assistant when MagicMirror starts and passes its state (listening / thinking / speaking) to the screen. */
const NodeHelper = require("node_helper");
const Log = require("logger");
const { Supervisor } = require("./lib/supervisor");

const moduleConfig = (name) => ((global.config && global.config.modules) || []).find((m) => m.module === name && !m.disabled);

module.exports = NodeHelper.create({
	start () {
		const own = moduleConfig("MMM-Voice");
		const cfg = { ...((own && own.config) || {}) };
		delete cfg.bottom; delete cfg.showTranscript; // screen-only options
		this.last = { event: "state", state: "idle" };
		this.supervisor = new Supervisor({
			config: cfg,
			log: Log,
			onEvent: (msg) => {
				if (msg.event === "state") this.last = msg;
				this.sendSocketNotification("VOICE_EVENT", msg);
			}
		});
		this.supervisor.start();
	},

	socketNotificationReceived (notification) {
		if (notification === "VOICE_INIT") this.sendSocketNotification("VOICE_EVENT", this.last); // page (re)loaded
	},

	stop () {
		if (this.supervisor) this.supervisor.stop();
	}
});
