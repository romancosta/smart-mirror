/* What each phone command does. Pure logic with injected I/O (settings file, quote lookup, notifications), so it
 * is unit-tested without a server. Every input is checked against a fixed list or pattern before it is used. */
"use strict";

const settingsLib = require("./settings");
const { userError } = require("./routes");
const { MAX_PHOTOS } = require("./photo");
const DAY = 24 * 60 * 60 * 1000;
const WHEEL = settingsLib.WHEEL;
const WHEEL_SPIN_MS = 5500; // how long the sketch wheel turns before it stops (the mirror animates exactly this long)
const WHEEL_OPEN_MS = 700; // a spin that also brings the wheel up waits for it to fade in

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
	 * @param {object} [o.sports]     {hideOffseason, leadDays} from config.js; null = no sports rows on the mirror
	 * @param {Function} o.fetchQuote  async ({symbol, assetClass}) => {symbol, name, price, assetClass}
	 * @param {Function} o.emit        (notification, payload) → mirror front-end
	 * @param {string} [o.settingsFile]
	 */
	constructor ({ config, defaultSymbols = ["UNH"], teams = [], sports = null, fantasy = false, backdrop = false, soundEvents = [], soundQuiet = null, testSound = null, volume = null, eggEnabled = false, wifiQr = () => false, photo = null, usage = null, wheel = false, greetings = [], fetchQuote, emit, settingsFile = settingsLib.DEFAULT_FILE, now = Date.now, random = Math.random, log = console }) {
		Object.assign(this, { config, defaultSymbols, teams, sports, fantasy, backdrop, soundEvents, soundQuiet, testSound, volume, eggEnabled, wifiQr, photo, usage, fetchQuote, emit, settingsFile, now, random, log });
		this.wheelEnabled = Boolean(wheel);
		this.greetings = [...new Set(greetings)]; // the lines the voice assistant picks from after the wake word (config.js)
		this.wheelUntil = 0; // the sketch wheel is on the mirror until then (it closes itself after wheelMinutes without a spin)
		this.wheelSpinUntil = 0; // still turning until then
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
			sports: this.sports ? { hideOffseason: s.sports.hideOffseason ?? this.sports.hideOffseason, leadDays: this.sports.leadDays } : null,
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
			wheel: this.wheelEnabled ? this.wheelState() : null,
			greetings: this.greetings.length > 1 ? this.greetingOdds() : null,
			photo: this.photo ? { ...this.photoView(), items: this.photoItems(), keepChoices: settingsLib.KEEP_DAYS, max: MAX_PHOTOS, range: settingsLib.PHOTO_SECONDS } : null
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
			sports: (b) => this.setSports(b),
			team: (b) => this.teamAction(b),
			fantasy: (b) => this.fantasyAction(b),
			sounds: (b) => this.sounds(b),
			volume: (b) => this.setVolume(b),
			standings: (b) => this.setStandings(b),
			screen: (b) => this.screen(b),
			background: (b) => this.setBackground(b),
			photo: (b) => this.photoAction(b),
			usage: (b) => this.usageAction(b),
			wheel: (b) => this.wheelAction(b),
			greetings: (b) => this.setGreetings(b),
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

	/** {hideOffseason} hides teams from the sports rows between seasons. Saved. */
	setSports ({ hideOffseason }) {
		if (!this.sports) throw userError("Sports aren't set up on this mirror.", 404);
		if (typeof hideOffseason !== "boolean") throw userError("Bad value.");
		this.settings.sports.hideOffseason = hideOffseason;
		this.persist();
		return { message: hideOffseason ? "Off-season teams hidden." : "Off-season teams shown." };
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

	/** The sketches the wheel holds now: the chosen seasons, minus the ones already spun when "no repeats" is on. */
	wheelPool () {
		const w = this.settings.wheel;
		return WHEEL.SKETCHES.filter((x) => w.seasons.includes(x.season) && !(w.noRepeats && w.used.includes(x.id)));
	}

	wheelOpen () { return this.wheelUntil > this.now(); }

	/** What the mirror draws: whether the wheel is up, its sketches (in order) and the last one it landed on. */
	wheelView () {
		return { kind: "wheel", open: this.wheelOpen(), ids: this.wheelPool().map((x) => x.id), last: this.settings.wheel.last, closeMs: Math.max(0, this.wheelUntil - this.now()) };
	}

	/** For the phone page. */
	wheelState () {
		const w = this.settings.wheel;
		const inSeasons = WHEEL.SKETCHES.filter((x) => w.seasons.includes(x.season)).length;
		const last = WHEEL.byId(w.last);
		return {
			open: this.wheelOpen(), spinning: this.wheelSpinUntil > this.now(), seasons: w.seasons, allSeasons: WHEEL.SEASONS, noRepeats: w.noRepeats,
			left: this.wheelPool().length, total: inSeasons, last: last ? { name: last.name, season: last.season, episode: last.episode } : null
		};
	}

	keepWheelUp (extraMs = 0) { this.wheelUntil = this.now() + extraMs + (this.config.wheelMinutes || 10) * 60 * 1000; }

	/** {action: "open"|"close"|"spin"|"reset"} | {action: "seasons", value: [1, 3]} | {action: "no_repeats", value: bool}.
	 * Spin picks the sketch here (so the phone and the voice assistant know it) and the mirror animates to it; it brings
	 * the wheel up first if it isn't showing. Returns landsInMs and `landed` ("Dan Flashes (season 2, episode 2)"). */
	wheelAction ({ action, value } = {}) {
		if (!this.wheelEnabled) throw userError("The sketch wheel isn't set up on this mirror.", 404);
		const w = this.settings.wheel;
		const spinning = this.wheelSpinUntil > this.now();
		if (action === "open") {
			this.keepWheelUp();
			this.emit("CONTROL_ACTION", this.wheelView());
			return { message: "Sketch wheel on the mirror." };
		}
		if (action === "close") {
			this.wheelUntil = 0;
			this.wheelSpinUntil = 0;
			this.emit("CONTROL_ACTION", this.wheelView());
			return {};
		}
		if (spinning) throw userError("It's still spinning.", 409);
		if (action === "spin") {
			let pool = this.wheelPool();
			let message = "Spinning…";
			if (!pool.length) { // "no repeats" has used every sketch: start over
				w.used = [];
				pool = this.wheelPool();
				message = "Every sketch has had its turn: the wheel is full again. Spinning…";
			}
			const pick = pool[Math.min(pool.length - 1, Math.floor(this.random() * pool.length))];
			const delay = this.wheelOpen() ? 0 : WHEEL_OPEN_MS;
			const ids = pool.map((x) => x.id); // the wheel as it turns: the pick is still on it
			this.wheelSpinUntil = this.now() + delay + WHEEL_SPIN_MS;
			this.keepWheelUp(delay + WHEEL_SPIN_MS);
			w.last = pick.id;
			if (!w.used.includes(pick.id)) w.used.push(pick.id);
			this.persist();
			this.emit("CONTROL_ACTION", { ...this.wheelView(), open: true, ids, spin: { pick: pick.id, delayMs: delay, ms: WHEEL_SPIN_MS } });
			return { message, landsInMs: delay + WHEEL_SPIN_MS, landed: `${pick.name} (season ${pick.season}, episode ${pick.episode})` };
		}
		if (action === "reset") {
			w.used = [];
			w.last = null;
		} else if (action === "seasons") {
			if (!Array.isArray(value) || !value.length || !value.every((x) => WHEEL.SEASONS.includes(x))) throw userError("Pick at least one season.");
			w.seasons = WHEEL.SEASONS.filter((x) => value.includes(x));
		} else if (action === "no_repeats" && typeof value === "boolean") {
			w.noRepeats = value;
		} else {
			throw userError("Bad value.");
		}
		this.persist();
		if (this.wheelOpen()) this.emit("CONTROL_ACTION", this.wheelView());
		return action === "reset" ? { message: "Wheel reset: every sketch is back on." } : {};
	}

	/** Each greeting's chance in %: set ones as set, the others split what's left evenly. voice/mirror_voice/assistant.py
	 * (_pick_greeting) does the same sum when it picks. */
	greetingOdds () {
		const set = new Map(this.settings.greetings.odds.filter((o) => this.greetings.includes(o.text)).map((o) => [o.text, o.percent]));
		const used = [...set.values()].reduce((a, b) => a + b, 0);
		const autos = this.greetings.length - set.size;
		const share = autos ? Math.max(0, 100 - used) / autos : 0;
		const total = used + share * autos;
		return this.greetings.map((text) => ({
			text, set: set.has(text),
			percent: total > 0 ? (100 * (set.has(text) ? set.get(text) : share)) / total : 100 / this.greetings.length
		}));
	}

	/** {text, percent: 0-100 | null (automatic)} or {reset: true} (all equal). Saved; the next greeting uses it. */
	setGreetings ({ text, percent, reset }) {
		if (this.greetings.length < 2) throw userError("Voice greetings aren't set up on this mirror.", 404);
		if (reset === true) {
			this.settings.greetings.odds = [];
			this.persist();
			return { message: "All greetings are equally likely." };
		}
		if (!this.greetings.includes(text)) throw userError("Unknown greeting.");
		if (percent !== null && !settingsLib.validPercent(percent)) throw userError("Bad value.");
		const others = this.settings.greetings.odds.filter((o) => o.text !== text && this.greetings.includes(o.text)); // also forgets lines no longer in config.js
		if (percent === null) {
			this.settings.greetings.odds = others;
			this.persist();
			return {};
		}
		if (others.length >= this.greetings.length - 1) throw userError("Keep one greeting on automatic: it gets what's left.");
		const room = Math.max(0, 100 - others.reduce((a, o) => a + o.percent, 0));
		const value = Math.min(percent, room);
		this.settings.greetings.odds = [...others, { text, percent: value }];
		this.persist();
		return value < percent ? { message: `Set to ${value}%: the other greetings you set use the rest.` } : {};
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

module.exports = { Controller, teamsFrom, ANIMATIONS, WHEEL_SPIN_MS, WHEEL_OPEN_MS };
