/* Starts the voice assistant when MagicMirror starts, passes its state (listening / thinking / speaking) to the screen,
 * and carries its mirror commands to MMM-Control (the phone page's own validated commands, over an in-process bus). */
const NodeHelper = require("node_helper");
const Log = require("logger");
const { Supervisor } = require("./lib/supervisor");
const { bus } = require("../MMM-Control/lib/voice");

const moduleConfig = (name) => ((global.config && global.config.modules) || []).find((m) => m.module === name && !m.disabled);

/** Ask MMM-Control over the bus; a missing or slow answer becomes a plain failure. */
function ask (event, ...args) {
	return new Promise((resolve) => {
		if (!bus.listenerCount(event)) return resolve(null);
		const t = setTimeout(() => resolve({ ok: false, message: "The mirror didn't answer in time." }), 8000);
		bus.emit(event, ...args, (r) => { clearTimeout(t); resolve(r); });
	});
}

module.exports = NodeHelper.create({
	start () {
		const own = moduleConfig("MMM-Voice");
		const cfg = { ...((own && own.config) || {}) };
		const commands = cfg.commands !== false;
		delete cfg.bottom; delete cfg.showTranscript; delete cfg.errorSeconds; // screen-only options
		this.last = { event: "state", state: "idle" };
		const launch = async () => {
			const tools = commands ? await ask("catalog") : null;
			if (commands && !tools) Log.warn("[MMM-Voice] MMM-Control isn't running: voice commands are off (questions still work)");
			this.supervisor = new Supervisor({
				config: { ...cfg, mirrorTools: tools || [] },
				log: Log,
				onEvent: (msg) => {
					if (msg.event === "state") this.last = msg;
					if (msg.event === "music") this.lastMusic = msg;
					this.sendSocketNotification("VOICE_EVENT", msg);
				},
				onCommand: async ({ name, args }) => {
					if (name === "_status") return { ok: true, message: (await ask("status")) || "" };
					return (await ask("command", name, args)) || { ok: false, message: "Mirror commands aren't available." };
				}
			});
			this.supervisor.start();
		};
		// MMM-Control's helper may start after this one: give it a moment to start answering.
		let tries = 0;
		const wait = () => (bus.listenerCount("catalog") || !commands || ++tries > 20 ? launch() : setTimeout(wait, 500));
		setTimeout(wait, 0);
	},

	socketNotificationReceived (notification) {
		if (notification === "VOICE_INIT") { // page (re)loaded
			this.sendSocketNotification("VOICE_EVENT", this.last);
			if (this.lastMusic) this.sendSocketNotification("VOICE_EVENT", this.lastMusic);
		}
	},

	stop () {
		if (this.supervisor) this.supervisor.stop();
	}
});
