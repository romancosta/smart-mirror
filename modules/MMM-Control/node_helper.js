/* Server side of the phone page: registers /control on MagicMirror's own web server (behind its LAN-only
 * ipWhitelist), keeps the validated settings file, and relays commands to the mirror as notifications. */
const fs = require("node:fs");
const path = require("node:path");
const NodeHelper = require("node_helper");
const Log = require("logger");
const settingsLib = require("./lib/settings");
const { Security, RateLimiter, loadSecret, parsePin } = require("./lib/security");
const { Controller, teamsFrom } = require("./lib/controller");
const routes = require("./lib/routes");
const net = require("./lib/net");
const { loadEnv } = require("./lib/env");
const { fetchQuote } = require("../MMM-Stock/lib/sources");
const { stockList } = require("../MMM-Stock/lib/list");
const soundsBus = require("../MMM-Sounds/lib/bus");
const { Volume } = require("./lib/volume");
const { PhotoStore, MAX_BYTES: PHOTO_MAX } = require("./lib/photo");
const { GreetingClips, MAX_BYTES: GREETING_MAX } = require("./lib/greeting");
const { spawn } = require("node:child_process");
const voice = require("./lib/voice");
const usageTracker = require("../MMM-Usage/lib/tracker");
const soundsLib = require("../MMM-Sounds/lib/detect");
const soundDefaults = require("../MMM-Sounds/lib/defaults");

/** "Silent 23:00–09:00" for the phone page, from MMM-Sounds' config (or its defaults). */
function quietText (mod) {
	if (!mod) return null;
	const cfg = mod.config || {};
	const q = cfg.quietHours === undefined ? soundDefaults.quietHours : cfg.quietHours;
	return q && q.start && q.end ? `Silent ${q.start}–${q.end}; test plays always work.` : "No quiet hours.";
}

// Tunables; override any of them in config.js → MMM-Control → config.
const DEFAULTS = {
	panelSeconds: 60, // team detail panel closes itself after this long
	publicUrl: "", // QR target override, e.g. "http://192.168.1.50:8080/control"; empty = the Pi's LAN IP
	allowedHosts: [], // extra host names the page may be opened by (mirror.local, <hostname>.local, IPs always work)
	stockSources: ["nasdaq", "yahoo", "finnhub"],
	requestTimeout: 10 * 1000,
	quoteChecksPerMinute: 10,
	brightnessMin: 10,
	sessionDays: 30, // a phone that entered the PIN stays logged in this long
	loginAttempts: 5, // wrong PINs allowed per phone…
	loginWindowMinutes: 15, // …per this many minutes
	commandsPerMinute: 60,
	audioCard: "Headphones", // ALSA card for the volume slider (null = no slider)
	audioControl: "PCM"
};

const moduleConfig = (name) => ((global.config && global.config.modules) || []).find((m) => m.module === name && !m.disabled);

/** Your own guest Wi-Fi QR image: data/wifi-qr.png (or .svg / .jpg / .jpeg / .webp), as a data URL; null if there isn't one (re-read each time, so swapping the file needs no restart). */
function wifiQrImage () {
	const types = { png: "image/png", svg: "image/svg+xml", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };
	for (const [ext, type] of Object.entries(types)) {
		try {
			const buf = fs.readFileSync(path.join(settingsLib.DATA_DIR, `wifi-qr.${ext}`));
			if (buf.length > 0 && buf.length < 2 * 1024 * 1024) return `data:${type};base64,${buf.toString("base64")}`;
		} catch { /* not there */ }
	}
	return null;
}

/** "Play on mirror" for a greeting recording: aplay → the ALSA default (the mirror speakers), like MMM-Sounds. */
function playWav (file) {
	try {
		const child = spawn("aplay", ["-q", file], { stdio: "ignore" });
		child.on("error", (e) => Log.warn(`[MMM-Control] can't play greeting: ${e.message}`));
		setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, 15000).unref();
	} catch (e) { Log.warn(`[MMM-Control] can't play greeting: ${e.message}`); }
}

module.exports = NodeHelper.create({
	start () {
		const own = moduleConfig("MMM-Control");
		this.cfg = { ...DEFAULTS, ...((own && own.config) || {}) };
		const env = loadEnv([path.join(__dirname, "..", "..", ".env")]);
		let pin;
		try { pin = parsePin(env.CONTROL_PIN); } catch (e) {
			Log.error(`[MMM-Control] ${e.message}; the phone page is disabled until it is fixed.`);
			this.expressApp.use("/control", (req, res) => res.status(503).type("text/plain").send(`Phone page disabled: ${e.message} (in ~/smart-mirror/.env).`));
			return;
		}
		const security = new Security({ secret: loadSecret(path.join(settingsLib.DATA_DIR, "control-secret")), pin, allowedHosts: this.cfg.allowedHosts, sessionDays: this.cfg.sessionDays });

		const stock = moduleConfig("MMM-Stock");
		const voiceCfg = moduleConfig("MMM-Voice");
		const lines = ((voiceCfg && voiceCfg.config && voiceCfg.config.greetings) || []).filter((x) => typeof x === "string" && x.trim());
		this.greetings = lines.length ? { lines, clips: new GreetingClips(), play: (file) => playWav(file) } : null;
		const sports = moduleConfig("MMM-TeamDetail") || moduleConfig("MMM-TeamSchedule");
		this.controller = new Controller({
			config: this.cfg,
			defaultSymbols: stockList({ symbol: "UNH", ...(stock && stock.config) }),
			teams: teamsFrom(sports && sports.config && sports.config.teams),
			fantasy: Boolean(moduleConfig("MMM-Fantasy")),
			backdrop: Boolean(moduleConfig("MMM-Backdrop")),
			soundEvents: moduleConfig("MMM-Sounds") ? soundsLib.EVENTS : [],
			soundQuiet: quietText(moduleConfig("MMM-Sounds")),
			testSound: (event) => new Promise((resolve) => { // answered by MMM-Sounds' helper over the in-process bus
				const t = setTimeout(() => resolve("unavailable"), 1000);
				soundsBus.emit("test", event, (r) => { clearTimeout(t); resolve(r); });
			}),
			fetchQuote: ({ symbol }) => fetchQuote({ symbol, sources: this.cfg.stockSources, requestTimeout: this.cfg.requestTimeout }, { finnhubKey: env.FINNHUB_API_KEY || "" }),
			emit: (n, p) => {
				this.sendSocketNotification(n, p);
				if (n === "CONTROL_SETTINGS") soundsBus.emit("settings", p); // sound on/off reaches MMM-Sounds directly
			},
			eggEnabled: Boolean(moduleConfig("MMM-Egg")),
			wifiQr: () => wifiQrImage(),
			photo: moduleConfig("MMM-Photo") ? (this.photo = new PhotoStore()) : null,
			greetings: this.greetings,
			usage: moduleConfig("MMM-Usage") ? (settings) => { const t = usageTracker.shared(); t.readLog(); return t.summary(settings); } : null,
			volume: this.cfg.audioCard ? new Volume({ card: this.cfg.audioCard, control: this.cfg.audioControl }) : null,
			log: Log
		});
		this.controller.initVolume();
		if (this.photo) { this.controller.expirePhotos(); setInterval(() => this.controller.expirePhotos(), 60 * 60 * 1000); } // photo keep times
		voice.serve(this.controller, Log); // the voice assistant (MMM-Voice) uses the same commands as the phone page

		routes.register(this.expressApp, {
			security,
			loginLimiter: new RateLimiter(this.cfg.loginAttempts, this.cfg.loginWindowMinutes * 60 * 1000),
			commandLimiter: new RateLimiter(this.cfg.commandsPerMinute, 60 * 1000),
			commands: this.controller.commands(),
			state: () => this.controller.state(),
			photo: this.photo ? { read: (id) => this.photo.read(id), upload: (buf) => this.controller.uploadPhoto(buf), maxBytes: PHOTO_MAX } : null,
			greeting: this.greetings ? { read: (key) => this.greetings.clips.read(key), upload: (key, buf) => this.controller.uploadGreeting(key, buf), maxBytes: GREETING_MAX } : null,
			log: Log
		});

		const port = (global.config && global.config.port) || 8080;
		this.urls = net.controlUrls({ publicUrl: this.cfg.publicUrl, port });
		Log.log(`[MMM-Control] phone page at ${this.urls.url} (${this.urls.label}); PIN ${pin ? "on" : "off"}`);
	},

	socketNotificationReceived (notification) {
		if (notification !== "CONTROL_INIT" || !this.controller) return;
		this.sendSocketNotification("CONTROL_SETTINGS", this.controller.publicSettings());
		// Re-read the address each time the mirror page loads (DHCP may have handed out a new one).
		this.urls = net.controlUrls({ publicUrl: this.cfg.publicUrl, port: (global.config && global.config.port) || 8080 });
		try {
			this.sendSocketNotification("CONTROL_QR", { ...this.urls, rows: net.qrRows(this.urls.url) });
		} catch (e) { Log.warn(`[MMM-Control] QR code unavailable: ${e.message}`); }
		if (this.photo) this.sendSocketNotification("CONTROL_PHOTO", this.controller.photoView()); // photos from the phone, if any
		this.sendSocketNotification("CONTROL_WIFI_QR", { src: wifiQrImage() }); // the guest Wi-Fi QR image, if you put one in data/
		this.sendSocketNotification("CONTROL_ACTION", { kind: "wifi", visible: this.controller.wifiVisible });
		this.sendSocketNotification("CONTROL_ACTION", { kind: "qr", visible: this.controller.qrVisible }); // a reloaded page keeps the phone's choice
	}
});
