/* MMM-Control — mirror side of the phone page. Invisible except for a QR code shown briefly after boot or on
 * request. Relays the phone's commands to other modules as notifications (no restarts). */
Module.register("MMM-Control", {
	defaults: {
		qrSize: 240, // px
		qrInvert: true // true = white code on black (matches the mirror); false = black on a white square, if a phone won't scan it
	},

	start () {
		this.qr = null;
		this.settings = null;
		this.qrTimer = null;
		this.sendSocketNotification("CONTROL_INIT", {});
	},

	getStyles () {
		return ["MMM-Control.css"];
	},

	notificationReceived (notification) {
		if (notification === "DOM_OBJECTS_CREATED") {
			this.hide(0, () => {}, { lockString: "control-qr" });
			if (this.settings) this.sendNotification("CONTROL_SETTINGS", this.settings); // late listeners
		}
	},

	socketNotificationReceived (notification, payload) {
		if (notification === "CONTROL_SETTINGS") {
			this.settings = payload;
			this.sendNotification("CONTROL_SETTINGS", payload);
		} else if (notification === "CONTROL_QR") {
			this.qr = payload;
			this.updateDom(0);
		} else if (notification === "CONTROL_ACTION") {
			this.action(payload || {});
		}
	},

	action (a) {
		if (a.kind === "remote") { // handled by MMM-Remote-Control's own node helper (monitor power, brightness)
			this.sendNotification("REMOTE_ACTION", a.value === undefined ? { action: a.action } : { action: a.action, value: a.value });
		} else if (a.kind === "team") {
			this.sendNotification(a.action === "open" ? "TEAM_DETAIL_OPEN" : "TEAM_DETAIL_CLOSE", a);
		} else if (a.kind === "fantasy") {
			this.sendNotification(a.action === "open" ? "FANTASY_DETAIL_OPEN" : "FANTASY_DETAIL_CLOSE", a);
		} else if (a.kind === "qr" && this.qr) {
			this.show(600, () => {}, { lockString: "control-qr" });
			clearTimeout(this.qrTimer);
			this.qrTimer = setTimeout(() => this.hide(1200, () => {}, { lockString: "control-qr" }), (a.seconds || 60) * 1000);
		}
	},

	getDom () {
		const w = document.createElement("div");
		w.className = "control-qr";
		if (!this.qr) return w;
		const rows = this.qr.rows;
		const n = rows.length;
		const quiet = 2; // modules of margin
		const NS = "http://www.w3.org/2000/svg";
		const svg = document.createElementNS(NS, "svg");
		svg.setAttribute("viewBox", `0 0 ${n + 2 * quiet} ${n + 2 * quiet}`);
		svg.setAttribute("width", this.config.qrSize);
		svg.setAttribute("height", this.config.qrSize);
		svg.setAttribute("shape-rendering", "crispEdges");
		const fg = this.config.qrInvert ? "#fff" : "#000";
		if (!this.config.qrInvert) {
			const bg = document.createElementNS(NS, "rect");
			bg.setAttribute("width", "100%"); bg.setAttribute("height", "100%"); bg.setAttribute("fill", "#fff");
			svg.appendChild(bg);
		}
		let d = "";
		rows.forEach((row, r) => {
			for (let c = 0; c < row.length; c++) if (row[c] === "1") d += `M${c + quiet} ${r + quiet}h1v1h-1z`;
		});
		const p = document.createElementNS(NS, "path");
		p.setAttribute("d", d);
		p.setAttribute("fill", fg);
		svg.appendChild(p);
		w.appendChild(svg);
		const t1 = document.createElement("div"); t1.className = "control-qr-title bright"; t1.textContent = "Mirror remote";
		const t2 = document.createElement("div"); t2.className = "control-qr-url dimmed"; t2.textContent = this.qr.label;
		w.appendChild(t1); w.appendChild(t2);
		return w;
	}
});
