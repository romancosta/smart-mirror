/* MMM-Voice — a small pill at the bottom of the mirror while the voice assistant is busy:
 * pulsing ring = listening, three dots = thinking, moving bars = speaking. Hidden when idle.
 * The assistant itself runs in voice/ (Python), started by this module's node helper. */
Module.register("MMM-Voice", {
	defaults: {
		bottom: 60, // px from the bottom of the screen
		showTranscript: true, // what it heard, in small text under the pill
		errorSeconds: 6 // how long a problem ("Claude key rejected") stays up
	},

	getStyles () { return ["MMM-Voice.css"]; },

	start () {
		this.state = "idle";
		this.message = "";
		this.heard = "";
		this.sendSocketNotification("VOICE_INIT", {});
	},

	socketNotificationReceived (n, msg) {
		if (n !== "VOICE_EVENT" || !msg) return;
		if (msg.event === "music") { // Spotify state: shown by MMM-NowPlaying
			this.sendNotification("MUSIC_STATE", msg);
			return;
		}
		if (msg.event === "heard") {
			this.heard = msg.text || "";
		} else if (msg.event === "state") {
			if (msg.state === "listening" && !msg.followUp) this.heard = "";
			if (msg.state === "idle") this.heard = "";
			this.state = msg.state;
			this.message = msg.message || "";
			clearTimeout(this.errorTimer);
			if (msg.state === "error") this.errorTimer = setTimeout(() => { this.state = "idle"; this.render(); }, this.config.errorSeconds * 1000);
		} else {
			return;
		}
		this.render();
	},

	getDom () {
		const root = document.createElement("div");
		root.className = "voice";
		root.style.bottom = `${Number(this.config.bottom)}px`;
		const pill = document.createElement("div");
		pill.className = "voice-pill";
		this.icon = document.createElement("span");
		this.icon.className = "voice-icon";
		for (let i = 0; i < 4; i++) this.icon.appendChild(document.createElement("i"));
		this.label = document.createElement("span");
		this.label.className = "voice-label";
		pill.append(this.icon, this.label);
		this.sub = document.createElement("div");
		this.sub.className = "voice-heard";
		root.append(pill, this.sub);
		this.root = root;
		// Both pieces live directly on <body>, so no region's layering or transform can put them behind (or mix them into) mirror text.
		this.glow = document.createElement("div");
		this.glow.className = "voice-glow";
		document.body.append(this.glow, root);
		this.render();
		return document.createComment("MMM-Voice overlay is attached to body");
	},

	render () {
		if (!this.root) return;
		const labels = { listening: "Listening…", thinking: "Thinking…", speaking: "Speaking", error: this.message || "Something went wrong" };
		const shown = Object.hasOwn(labels, this.state);
		this.root.className = `voice ${shown ? `on ${this.state}` : ""}`;
		this.glow.className = `voice-glow${this.state === "listening" ? " on" : ""}`;
		this.label.textContent = labels[this.state] || "";
		const heard = this.config.showTranscript && this.heard && this.state !== "error" && shown ? `“${this.heard}”` : "";
		this.sub.textContent = heard.length > 90 ? `${heard.slice(0, 88)}…”` : heard;
	}
});
