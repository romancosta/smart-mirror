/* What each phone command does. Pure logic with injected I/O (settings file, quote lookup, notifications), so it
 * is unit-tested without a server. Every input is checked against a fixed list or pattern before it is used. */
"use strict";

const settingsLib = require("./settings");
const { userError } = require("./routes");
const { MAX_PHOTOS } = require("./photo");
const { greetingKey, MAX_SECONDS: GREETING_MAX_SECONDS } = require("./greeting");
const DAY = 24 * 60 * 60 * 1000;

/** Stick-figure acts the menu can play (names match MMM-Egg/acts.js). */
const ANIMATIONS = [
	{ name: "opinion", label: "Strong opinion" }, { name: "cartwheel", label: "Cartwheel" }, { name: "wipeout", label: "Cartwheel wipeout" },
	{ name: "sprint", label: "Sprint" }, { name: "runby", label: "Passing opinion" }, { name: "parabike", label: "Parachute bike" },
	{ name: "moonwalk", label: "Moonwalk" }, { name: "pogo", label: "Pogo stick" }, { name: "skate", label: "Skateboard" }, { name: "peekaboo", label: "Peekaboo" }, { name: "panic", label: "Panic run" }
];
const { RateLimiter } = require("./security");

class Controller {
	/**
	 * @param {object} o
	 * @param {object} o.config        MMM-Control config (stockSources, requestTimeout, panelSeconds, brightnessMin)
	 * @param {Array<string|{symbol, assetClass}>} o.defaultSymbols the tickers in config.js (used when the phone hasn't picked any)
	 * @param {object[]} o.teams       [{key, name, standings: [{label}]}]
	 * @param {Function} o.fetchQuote  async ({symbol, assetClass}) => {symbol, name, price, assetClass}
	 * @param {Function} o.emit        (notification, payload) → mirror front-end
	 * @param {object} [o.greetings]  {lines: [text], clips: GreetingClips, play: (file) => void}: recordings of the voice's greetings
	 * @param {string} [o.settingsFile]
	 */
	constructor ({ config, defaultSymbols = ["UNH"], teams = [], fantasy = false, backdrop = false, soundEvents = [], soundQuiet = null, testSound = null, volume = null, eggEnabled = false, wifiQr = () => false, photo = null, greetings = null, usage = null, fetchQuote, emit, settingsFile = settingsLib.DEFAULT_FILE, now = Date.now, log = console }) {
		Object.assign(this, { config, defaultSymbols, teams, fantasy, backdrop, soundEvents, soundQuiet, testSound, volume, eggEnabled, wifiQr, photo, greetings, usage, fetchQuote, emit, settingsFile, now, log });
		this.settings = settingsLib.load(settingsFile);
		if (!this.settings.stock.favorites) this.settings.stock.favorites = this.defaultList().map((x) => x.symbol).slice(0, settingsLib.MAX_FAVORITES); // first run: config's
		this.lookups = new RateLimiter(config.quoteChecksPerMinute || 10, 60 * 1000, now); // outbound quote checks
		this.detail = null; // {team, choice, until} or {fantasy: true, until}: whichever panel is up
		this.brightness = 100;
		this.volumeLevel = null; // what the speakers are at (null = no sound card / not read yet → no slider)
		this.wifiVisible = false; // guest Wi-Fi QR (your own image in data/): off until switched on, off again after a restart
		this.qrVisible = true; // memory only: every MagicMirror start shows the QR code again
	}

	/** What the mirror shows: the phone's list, else config.js's tickers. */
	list () {
		return this.settings.stock.list || this.defaultList();
	}

	defaultList () {
		return this.defaultSymbols.map((d) => (typeof d === "string" ? { symbol: d, name: null, assetClass: null } : { symbol: d.symbol, name: null, assetClass: d.assetClass || null }));
	}

	team (key) { return this.teams.find((t) => t.key === String(key)); }

	persist () {
		this.settings = settingsLib.save(this.settings, this.settingsFile);
		this.emit("CONTROL_SETTINGS", this.publicSettings());
	}

	/** What modules on the mirror get (and what's saved): settings only, no secrets. */
	publicSettings () {
		return structuredClone(this.settings);
	}

	/** Everything the phone page shows. */
	state () {
		const s = this.settings;
		const open = this.detail && this.detail.until > this.now() ? this.detail : null;
		return {
			stock: { list: this.list().map((x) => ({ symbol: x.symbol, name: x.name })), favorites: s.stock.favorites, max: settingsLib.MAX_STOCKS, isDefault: !s.stock.list },
			news: { enabled: s.news.enabled, hide: s.news.hide },
			teams: this.teams.map((t) => ({ key: t.key, name: t.name, standings: t.standings.map((x) => x.label), choice: this.choice(t) })),
			detail: open ? (open.fantasy ? { fantasy: true } : { team: open.team }) : null,
			fantasy: this.fantasy,
			sounds: { enabled: s.sounds.enabled, events: this.soundEvents, quiet: this.soundQuiet, volume: this.volumeLevel },
			egg: this.eggEnabled,
			animations: this.eggEnabled ? ANIMATIONS : [],
			brightness: this.brightness,
			background: this.backdrop ? { ...s.background, scenes: Object.entries(settingsLib.SCENES).map(([name, d]) => ({ name, label: d.label })) } : null,
			qr: this.qrVisible,
			wifi: { available: Boolean(this.wifiQr()), visible: this.wifiVisible },
			usage: this.usage ? { ...this.settings.usage, ...this.usage(this.settings.usage) } : null,
			photo: this.photo ? { ...this.photoView(), items: this.photoItems(), keepChoices: settingsLib.KEEP_DAYS, max: MAX_PHOTOS, range: settingsLib.PHOTO_SECONDS } : null,
			greetings: this.greetingItems()
		};
	}

	choice (t) {
		const c = this.settings.standings[t.key];
		return Number.isInteger(c) && c < t.standings.length ? c : 0;
	}

	commands () {
		return {
			stocks: (b) => this.stocks(b),
			news: (b) => this.setNews(b),
			team: (b) => this.teamAction(b),
			fantasy: (b) => this.fantasyAction(b),
			sounds: (b) => this.sounds(b),
			volume: (b) => this.setVolume(b),
			standings: (b) => this.setStandings(b),
			screen: (b) => this.screen(b),
			background: (b) => this.setBackground(b),
			photo: (b) => this.photoAction(b),
			greeting: (b) => this.greetingAction(b),
			usage: (b) => this.usageAction(b),
			egg: () => this.egg(),
			animation: (b) => this.animation(b)
		};
	}

	/** {action: "add"|"remove"|"up"|"down", symbol}. Add checks a live quote first; the list order is the mirror's order. */
	async stocks ({ action, symbol }) {
		const sym = settingsLib.normalizeSymbol(symbol);
		if (!sym) throw userError("Use a ticker like AAPL, SPY or BRK.B.");
		const list = this.list().map((x) => ({ ...x }));
		const at = list.findIndex((x) => x.symbol === sym);
		const max = settingsLib.MAX_STOCKS;
		let message;
		if (action === "add") {
			if (at >= 0) throw userError(`${sym} is already on the mirror.`);
			if (list.length >= max) throw userError(`The mirror shows up to ${max} stocks. Remove one first.`);
			if (!this.lookups.hit("quote")) throw userError("Too many lookups. Wait a minute.", 429);
			let q;
			try {
				q = await this.fetchQuote({ symbol: sym });
			} catch (e) {
				this.log.warn(`[MMM-Control] quote check for ${sym} failed: ${e.message}`);
				throw userError(`No quote found for ${sym}. Check the symbol.`);
			}
			list.push({ symbol: sym, name: q.name || null, assetClass: q.assetClass || null });
			this.addFavorite(sym, list);
			message = `Added ${sym}${q.name ? ` (${q.name})` : ""}.`;
		} else if (action === "remove") {
			if (at < 0) throw userError(`${sym} isn't on the mirror.`);
			if (list.length <= 1) throw userError("Keep at least one stock.");
			list.splice(at, 1);
			message = `Removed ${sym}.`;
		} else if (action === "up" || action === "down") {
			if (at < 0) throw userError(`${sym} isn't on the mirror.`);
			const to = at + (action === "up" ? -1 : 1);
			if (to < 0 || to >= list.length) return {};
			[list[at], list[to]] = [list[to], list[at]];
		} else {
			throw userError("Bad value.");
		}
		this.settings.stock.list = list;
		this.persist();
		return message ? { message } : {};
	}

	/** Every added ticker becomes a quick-pick favorite; when full, the oldest one not on the mirror makes room. */
	addFavorite (sym, list) {
		const favs = this.settings.stock.favorites.filter((f) => f !== sym);
		if (favs.length >= settingsLib.MAX_FAVORITES) {
			const drop = favs.findIndex((f) => !list.some((x) => x.symbol === f));
			favs.splice(drop >= 0 ? drop : 0, 1);
		}
		favs.push(sym);
		this.settings.stock.favorites = favs;
	}

	/** {enabled} switches the widget; {hide: [...]} replaces the "hide stories mentioning" list. */
	setNews ({ enabled, hide }) {
		if (hide !== undefined) {
			if (!Array.isArray(hide) || enabled !== undefined) throw userError("Bad value.");
			const words = [];
			for (const w of hide) {
				const n = settingsLib.normalizeHideWord(w);
				if (!n) throw userError("Use a word or short phrase (2–30 letters or numbers).");
				words.push(n);
			}
			const list = settingsLib.dedupeWords(words);
			if (list.length > settingsLib.MAX_HIDE) throw userError(`That's the limit (${settingsLib.MAX_HIDE}). Remove one first.`);
			this.settings.news.hide = list;
			this.persist();
			return {};
		}
		if (typeof enabled !== "boolean") throw userError("Bad value.");
		this.settings.news.enabled = enabled;
		this.persist();
		return { message: enabled ? "News on." : "News off." };
	}

	/** {enabled} switches sound cues on/off (saved); {test: event} plays that event's sound now, even in quiet hours. */
	async sounds ({ enabled, test }) {
		if (!this.soundEvents.length) throw userError("Sounds aren't set up on this mirror.", 404);
		if (test !== undefined) {
			if (enabled !== undefined || !this.soundEvents.includes(test)) throw userError("Unknown sound.");
			const r = this.testSound ? await this.testSound(test) : "unavailable";
			const msg = { queued: `Playing ${test}.`, silent: `${test} has no sound (set in config.js).`, full: "Busy; try again in a few seconds." }[r];
			return { message: msg || "The sound player isn't running." };
		}
		if (typeof enabled !== "boolean") throw userError("Bad value.");
		this.settings.sounds.enabled = enabled;
		this.persist();
		return { message: enabled ? "Sounds on." : "Sounds off." };
	}

	/** At MagicMirror start: re-apply the level saved from the phone (if any), then read what the speakers are at. */
	async initVolume () {
		if (!this.volume) return;
		try {
			const saved = this.settings.sounds.volume;
			if (saved !== null) await this.volume.set(saved);
			this.volumeLevel = await this.volume.get();
		} catch (e) {
			this.log.warn(`[MMM-Control] speaker volume unavailable (${e.message}); the phone page hides the slider`);
		}
	}

	/** {value: 0-100} on the mapped scale. Saved, re-applied at every start; a short test sound lets you hear it. */
	async setVolume ({ value }) {
		if (!this.volume || this.volumeLevel === null) throw userError("Volume control isn't available on this mirror.", 404);
		if (!Number.isInteger(value) || value < 0 || value > 100) throw userError("Bad volume.");
		try {
			await this.volume.set(value);
		} catch (e) {
			this.log.warn(`[MMM-Control] volume change failed: ${e.message}`);
			throw userError("Couldn't change the volume. See the audio section of diagnose.sh.", 500);
		}
		this.volumeLevel = value;
		this.settings.sounds.volume = value;
		this.persist();
		if (value > 0 && this.testSound && this.soundEvents.length) this.testSound("tipoff").catch(() => {}); // hear the new level
		return { message: `Volume ${value}%.` };
	}

	/** Fantasy matchup panel (MMM-Fantasy): same band and timer as the team panel; opening one closes the other. */
	fantasyAction ({ action }) {
		if (!this.fantasy) throw userError("Fantasy isn't set up on this mirror.", 404);
		if (action === "close") {
			if (this.detail && this.detail.fantasy) this.detail = null;
			this.emit("CONTROL_ACTION", { kind: "fantasy", action: "close" });
			return {};
		}
		if (action !== "open") throw userError("Bad value.");
		this.detail = { fantasy: true, until: this.now() + this.config.panelSeconds * 1000 };
		this.emit("CONTROL_ACTION", { kind: "fantasy", action: "open", seconds: this.config.panelSeconds });
		return { message: `Fantasy matchup on the mirror for ${this.config.panelSeconds} s.` };
	}

	/** {action: "open"|"close"} the usage table on the mirror (closes itself after panelSeconds), or
	 * {action: "set", balance, since, budget}: the Claude credit you loaded, when, and a monthly budget (null = not set). */
	usageAction ({ action, balance, since, budget }) {
		if (!this.usage) throw userError("Usage tracking isn't set up on this mirror.", 404);
		if (action === "open" || action === "close") {
			this.emit("CONTROL_ACTION", { kind: "usage", action, seconds: this.config.panelSeconds });
			return action === "open" ? { message: `Usage on the mirror for ${this.config.panelSeconds} s.` } : {};
		}
		if (action !== "set") throw userError("Bad value.");
		const money = (v) => (v === null || v === "" ? null : settingsLib.validDollars(Number(v)));
		const next = { ...this.settings.usage };
		if (balance !== undefined) { next.balance = money(balance); if (balance !== null && balance !== "" && next.balance === null) throw userError("Enter an amount like 10 or 25.50."); }
		if (budget !== undefined) { next.budget = money(budget); if (budget !== null && budget !== "" && next.budget === null) throw userError("Enter an amount like 5 or 20."); }
		if (since !== undefined) {
			if (since && !settingsLib.DATE_RE.test(String(since))) throw userError("Pick a date.");
			next.since = since || null;
		}
		this.settings.usage = next;
		this.persist();
		return { message: "Saved." };
	}

	teamAction ({ action, team }) {
		if (action === "close") {
			if (this.detail && !this.detail.fantasy) this.detail = null;
			this.emit("CONTROL_ACTION", { kind: "team", action: "close" });
			return {};
		}
		const t = this.team(team);
		if (action !== "open" || !t) throw userError("Unknown team.");
		const choice = this.choice(t);
		this.detail = { team: t.key, choice, until: this.now() + this.config.panelSeconds * 1000 };
		this.emit("CONTROL_ACTION", { kind: "team", action: "open", team: t.key, standings: choice, seconds: this.config.panelSeconds });
		return { message: `${t.name} on the mirror for ${this.config.panelSeconds} s.` };
	}

	setStandings ({ team, choice }) {
		const t = this.team(team);
		if (!t || !Number.isInteger(choice) || choice < 0 || choice >= t.standings.length) throw userError("Unknown table.");
		this.settings.standings[t.key] = choice;
		this.persist();
		if (this.detail && this.detail.team === t.key && this.detail.until > this.now()) { // switch the open panel live
			this.detail.choice = choice;
			this.emit("CONTROL_ACTION", { kind: "team", action: "open", team: t.key, standings: choice, keepTimer: true, seconds: Math.ceil((this.detail.until - this.now()) / 1000) });
		}
		return {};
	}

	/** {scene: name | null (off)} and/or {level: 10-100}: the animated scene behind the modules (MMM-Backdrop). Saved. */
	setBackground ({ scene, level }) {
		if (!this.backdrop) throw userError("Backgrounds aren't set up on this mirror.", 404);
		const bg = this.settings.background;
		if (scene !== undefined && scene !== null && !Object.hasOwn(settingsLib.SCENES, scene)) throw userError("Unknown background.");
		if (level !== undefined && !settingsLib.validLevel(level)) throw userError("Bad strength.");
		if (scene === undefined && level === undefined) throw userError("Bad value.");
		if (scene !== undefined) bg.scene = scene;
		if (level !== undefined) bg.level = level;
		this.persist();
		return scene === undefined ? {} : { message: scene ? `${settingsLib.SCENES[scene].label} background.` : "Background off." };
	}

	/** What the mirror shows: the photo ids, the one on screen (newest if unset/removed), slideshow settings. */
	photoView () {
		const ids = this.photo.list();
		const p = this.settings.photo;
		return { ids, current: ids.includes(p.current) ? p.current : ids.at(-1) || null, slideshow: p.slideshow, seconds: p.seconds };
	}

	keepDays (id) { return Object.hasOwn(this.settings.photo.keep, id) ? this.settings.photo.keep[id] : settingsLib.DEFAULT_KEEP; }

	/** For the phone: each photo's keep time and when it will be deleted (null = kept until removed). */
	photoItems () {
		return this.photo.list().map((id) => {
			const days = this.keepDays(id);
			return { id, keep: days, expires: days ? this.photo.added(id) + days * DAY : null };
		});
	}

	/** Deletes photos past their keep time (hourly and at start). */
	expirePhotos () {
		if (!this.photo) return;
		const gone = this.photoItems().filter((p) => p.expires !== null && p.expires <= this.now());
		for (const p of gone) this.photo.remove(p.id);
		const ids = this.photo.list();
		const keep = this.settings.photo.keep;
		const stale = Object.keys(keep).filter((id) => !ids.includes(id));
		for (const id of stale) delete keep[id];
		if (gone.length || stale.length) {
			this.log.log(`[MMM-Control] ${gone.length} photo(s) past their keep time deleted`);
			this.showPhotos();
		}
	}

	showPhotos () {
		this.persist();
		this.emit("CONTROL_PHOTO", this.photoView());
	}

	/** A new photo from the phone (already a small JPEG): saved to data/photos/ and put on the mirror. */
	uploadPhoto (buf) {
		if (!this.photo) throw userError("Photos aren't set up on this mirror.", 404);
		try {
			this.settings.photo.current = this.photo.add(buf);
		} catch (e) {
			if (e.status === 409) throw userError(`That's the limit (${MAX_PHOTOS}). Remove one first.`, 409);
			throw e; // 415: not a JPEG
		}
		this.showPhotos();
		return { message: "Photo on the mirror." };
	}

	/** The voice's greeting lines (config.js → MMM-Voice → greetings) and which have your own recording; null = no greetings. */
	greetingItems () {
		const g = this.greetings;
		if (!g || !g.lines.length) return null;
		return g.lines.map((text) => { const key = greetingKey(text); return { text, key, recorded: g.clips.has(key) }; });
	}

	greetingLine (key) {
		const line = (this.greetingItems() || []).find((x) => x.key === key);
		if (!line) throw userError("That greeting isn't in the list any more. Reload the page.", 404);
		return line;
	}

	/** Your recording of one greeting line (a WAV the phone already converted): saved to data/greetings/, used from the next wake-up. */
	uploadGreeting (key, buf) {
		if (!this.greetings) throw userError("Greetings aren't set up on this mirror.", 404);
		const line = this.greetingLine(String(key));
		try { this.greetings.clips.save(line.key, buf); } catch (e) {
			if (e.status === 415) throw userError(`Use a recording between 0.3 and ${GREETING_MAX_SECONDS} seconds long.`, 415);
			throw e;
		}
		this.log.log(`[MMM-Control] greeting recording saved for "${line.text}"`);
		return { message: `Saved. The mirror will say "${line.text}" in your recording.` };
	}

	/** {action: "play"|"remove", key}: hear a recording on the mirror's speakers, or go back to the computer voice. */
	greetingAction ({ action, key }) {
		if (!this.greetings) throw userError("Greetings aren't set up on this mirror.", 404);
		const line = this.greetingLine(String(key));
		if (!line.recorded) throw userError("That greeting has no recording.", 404);
		if (action === "play") {
			this.greetings.play(this.greetings.clips.file(line.key));
			return { message: "Playing on the mirror." };
		}
		if (action === "remove") {
			this.greetings.clips.remove(line.key);
			return { message: "Recording removed. The computer voice says it again." };
		}
		throw userError("Bad action.");
	}

	/** {action: "show"|"remove", id} | {action: "keep", id, value: days} | {action: "remove_all"} |
	 *  {action: "slideshow", value: bool} | {action: "seconds", value: 5-120}. Saved. */
	photoAction ({ action, id, value }) {
		if (!this.photo) throw userError("Photos aren't set up on this mirror.", 404);
		const p = this.settings.photo;
		let message;
		if (action === "show" || action === "remove" || action === "keep") {
			if (!this.photo.has(id)) throw userError("That photo is gone.", 404);
			if (action === "show") p.current = id;
			else if (action === "remove") { this.photo.remove(id); delete p.keep[id]; message = "Photo removed."; } else {
				if (!settingsLib.KEEP_DAYS.includes(value)) throw userError("Bad value.");
				if (value === settingsLib.DEFAULT_KEEP) delete p.keep[id]; else p.keep[id] = value;
				if (value && this.photo.added(id) + value * DAY <= this.now()) { this.photo.remove(id); delete p.keep[id]; message = "Photo removed (older than that)."; }
			}
		} else if (action === "remove_all") {
			for (const pid of this.photo.list()) this.photo.remove(pid);
			p.keep = {};
			p.current = null;
			message = "All photos removed.";
		} else if (action === "slideshow" && typeof value === "boolean") {
			p.slideshow = value;
			message = value ? "Slideshow on." : "Slideshow off.";
		} else if (action === "seconds" && settingsLib.validSeconds(value)) {
			p.seconds = value;
		} else {
			throw userError("Bad value.");
		}
		this.showPhotos();
		return message ? { message } : {};
	}

	/** The unmarked egg at the bottom of the phone page. */
	egg () {
		if (!this.eggEnabled) throw userError("Nothing here.", 404);
		this.emit("CONTROL_ACTION", { kind: "egg" });
		return {};
	}

	/** Menu → Settings → Animations: play any act now (not counted toward the random daily limit). */
	animation (b) {
		if (!this.eggEnabled) throw userError("Nothing here.", 404);
		const name = b && b.name;
		if (!ANIMATIONS.some((a) => a.name === name)) throw userError("Unknown animation.");
		this.emit("CONTROL_ACTION", { kind: "egg", act: name });
		return { message: "Playing on the mirror" };
	}

	screen ({ action, value }) {
		switch (action) {
			case "monitor_on": this.emit("CONTROL_ACTION", { kind: "remote", action: "MONITORON" }); return { message: "Screen on." };
			case "monitor_off": this.emit("CONTROL_ACTION", { kind: "remote", action: "MONITOROFF" }); return { message: "Screen off." };
			case "brightness": {
				if (!Number.isInteger(value) || value < this.config.brightnessMin || value > 100) throw userError("Bad brightness.");
				this.brightness = value;
				this.emit("CONTROL_ACTION", { kind: "remote", action: "BRIGHTNESS", value });
				return {};
			}
			case "qr": {
				if (typeof value !== "boolean") throw userError("Bad value.");
				this.qrVisible = value;
				this.emit("CONTROL_ACTION", { kind: "qr", visible: value });
				return { message: value ? "QR code shown." : "QR code hidden until the mirror restarts (or you turn it back on)." };
			}
			case "wifi": {
				if (typeof value !== "boolean") throw userError("Bad value.");
				if (value && !this.wifiQr()) throw userError("No Wi-Fi QR image found (save it as data/wifi-qr.png on the Pi).");
				this.wifiVisible = value;
				this.emit("CONTROL_ACTION", { kind: "wifi", visible: value });
				return { message: value ? "Guest Wi-Fi QR shown." : "Guest Wi-Fi QR hidden." };
			}
			default: throw userError("Unknown screen action.");
		}
	}
}

/** Teams for the phone, from the sports config: key = ESPN id, standings = the tables the detail panel can show. */
function teamsFrom (teams) {
	return (teams || []).filter((t) => t && /^[0-9]{1,8}$/.test(String(t.id))).map((t) => ({
		key: String(t.id),
		name: String(t.name || t.id),
		standings: Array.isArray(t.standings) && t.standings.length ? t.standings.map((s) => ({ label: String(s.label || s.league) })) : [{ label: "Standings" }]
	}));
}

module.exports = { Controller, teamsFrom, ANIMATIONS };
