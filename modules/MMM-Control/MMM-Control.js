/* MMM-Control — mirror side of the phone page. Shows a small QR code to it (left of the temperature, always on) and, on request from the phone page, a guest Wi-Fi QR beside it.
 * until the next restart. Relays the phone's commands to other modules as notifications (no restarts). */
Module.register("MMM-Control", {
	defaults: {
		qrSize: 130, // px
		qrCenterX: 705, // px from the left edge: the remote code, always shown, in the right half of the gap between the clock (right edge ~370) and the temperature (left edge ~810)
		qrCenterY: 132, // px from the top: centre of the band between the top margin and the line above the 5-day forecast (~215)
		wifiCenterX: 535, // px from the left edge: the guest Wi-Fi code, to the left of the remote code (same height)
		wifiSize: 160, // px tall (the band above the forecast divider is ~165 px)
		wifiCrop: [20, 13, 20, 13], // % trimmed off [left, top, right, bottom] of a square image (the white margin around the code); null = show it whole
		wifiInvert: false, // the guest Wi-Fi QR is shown as supplied (usually black on white); true flips it to white on black (some scanners can't read that)
		qrInvert: true // true = white code on black (matches the mirror); false = black on a white square, if a phone won't scan it
	},

	start () {
		this.qr = null;
		this.wifi = null; // {src}: the guest Wi-Fi QR image
		this.wifiVisible = false;
		this.settings = null;
		this.sendSocketNotification("CONTROL_INIT", {});
	},

	getStyles () {
		return ["MMM-Control.css"];
	},

	notificationReceived (notification) {
		if (notification === "DOM_OBJECTS_CREATED") {
			if (this.settings) this.sendNotification("CONTROL_SETTINGS", this.settings); // late listeners
			if (this.photo) this.sendNotification("CONTROL_PHOTO", this.photo);
		}
	},

	socketNotificationReceived (notification, payload) {
		if (notification === "CONTROL_SETTINGS") {
			this.settings = payload;
			this.sendNotification("CONTROL_SETTINGS", payload);
		} else if (notification === "CONTROL_QR") {
			this.qr = payload;
			this.updateDom(0);
		} else if (notification === "CONTROL_PHOTO") {
			this.photo = payload;
			this.sendNotification("CONTROL_PHOTO", payload); // {ids, current, slideshow, seconds}: drawn by MMM-Photo
		} else if (notification === "CONTROL_WIFI_QR") {
			this.wifi = payload && payload.src ? payload : null;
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
		} else if (a.kind === "usage") {
			this.sendNotification(a.action === "open" ? "USAGE_OPEN" : "USAGE_CLOSE", a);
		} else if (a.kind === "wheel") {
			this.sendNotification("WHEEL_VIEW", a); // {open, ids, last, closeMs, spin?}: drawn by MMM-Wheel
		} else if (a.kind === "egg") {
			this.sendNotification("EASTER_EGG", a.act ? { act: a.act } : undefined);
		} else if (a.kind === "wifi") {
			this.wifiVisible = a.visible === true;
			this.updateDom(0);
		}
	},

	getDom () {
		const root = document.createElement("div");
		const place = (x) => { // codes are placed on the screen, not in the (off-centre) top_center flow
			const e = document.createElement("div"); e.className = "control-qr";
			e.style.left = `${x}px`; e.style.top = `${Number(this.config.qrCenterY)}px`;
			root.appendChild(e); return e;
		};
		if (this.wifiVisible && this.wifi) { // guest Wi-Fi code, to the left of the remote code, while switched on
			const w = place(Number(this.config.wifiCenterX));
			const img = document.createElement("img");
			const [l, t, r, b] = this.config.wifiCrop || [0, 0, 0, 0];
			const h = Number(this.config.wifiSize); const wd = h * (100 - l - r) / (100 - t - b); // square source image
			img.src = this.wifi.src; img.width = Math.round(wd); img.height = h; img.alt = "Guest Wi-Fi";
			img.style.cssText = `display:block;margin:0 auto;object-fit:fill;object-view-box:inset(${t}% ${r}% ${b}% ${l}%);${this.config.wifiInvert ? "filter:invert(1);" : ""}`;
			w.appendChild(img);
		}
		if (!this.qr) return root;
		const w = place(Number(this.config.qrCenterX)); // the remote code: always there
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
		return root;
	}
});
