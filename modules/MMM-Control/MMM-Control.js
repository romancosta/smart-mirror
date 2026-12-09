/* MMM-Control — mirror side of the phone page. Shows a small QR code to it (top centre), which the phone can hide
 * until the next restart. Relays the phone's commands to other modules as notifications (no restarts). */
Module.register("MMM-Control", {
	defaults: {
		qrSize: 130, // px
		qrOffset: 70, // px right of centre (top_center sits between the clock and the weather)
		qrInvert: true // true = white code on black (matches the mirror); false = black on a white square, if a phone won't scan it
	},

	start () {
		this.qr = null;
		this.settings = null;
		this.sendSocketNotification("CONTROL_INIT", {});
	},

	getStyles () {
		return ["MMM-Control.css"];
	},

	notificationReceived (notification) {
		if (notification === "DOM_OBJECTS_CREATED") {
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
		} else if (a.kind === "egg") {
			this.sendNotification("EASTER_EGG", a.act ? { act: a.act } : undefined);
		} else if (a.kind === "qr") {
			if (a.visible === false) this.hide(600, () => {}, { lockString: "control-qr" });
			else this.show(600, () => {}, { lockString: "control-qr" });
		}
	},

	getDom () {
		const w = document.createElement("div");
		w.className = "control-qr";
		w.style.transform = `translateX(${Number(this.config.qrOffset) || 0}px)`;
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
		const t = document.createElement("div"); t.className = "control-qr-url dimmed"; t.textContent = "mirror remote";
		w.appendChild(t);
		return w;
	}
});
