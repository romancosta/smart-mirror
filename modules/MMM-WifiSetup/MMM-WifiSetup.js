/* MMM-WifiSetup — a banner that appears ONLY while the Wi-Fi setup hotspot (comitup) is up, telling you how to
 * join a new network from your phone. Invisible the rest of the time. Rendering only. */
Module.register("MMM-WifiSetup", {
	defaults: {
		stateFile: "/run/smart-mirror/wifi.json", // written by scripts/comitup-callback
		pollInterval: 3000,
		showPassword: true // the hotspot password is only meaningful to someone physically near the mirror
	},

	start () {
		this.view = { active: false };
		this.sendSocketNotification("WIFI_INIT", { identifier: this.identifier, config: this.config });
	},

	getStyles () {
		return ["MMM-WifiSetup.css"];
	},

	socketNotificationReceived (notification, payload) {
		if (notification !== "WIFI_VIEW" || payload.identifier !== this.identifier) return;
		this.view = payload.view;
		this.updateDom(0);
		if (this.view.active) this.show(0, () => {}, { lockString: "wifi-setup" }); else this.hide(0, () => {}, { lockString: "wifi-setup" });
	},

	getDom () {
		const w = document.createElement("div");
		const v = this.view;
		if (!v || !v.active) return w;
		w.className = "wifisetup";
		const line = (cls, text) => { const d = document.createElement("div"); d.className = cls; d.textContent = text; w.appendChild(d); };
		line("wifisetup-title dimmed", v.title);
		line("wifisetup-step bright", v.step1);
		if (v.password) line("wifisetup-pw bright", v.password);
		line("wifisetup-step", v.step2);
		return w;
	}
});
