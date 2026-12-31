/* Phone page logic. Every piece of text from the server is set with textContent (never parsed as HTML). */
"use strict";

const $ = (id) => document.getElementById(id);
let csrf = "";
let state = null;
let busy = false;

let toastTimer = null;
/** Shows a message in the toast above the tab bar; info fades after 3.5 s, errors after 6 s. */
function status (msg, isError = false) {
	const s = $("status");
	clearTimeout(toastTimer);
	s.textContent = msg || "";
	s.className = `toast${msg ? " show" : ""}${isError ? " err" : ""}`;
	if (msg) toastTimer = setTimeout(() => { s.classList.remove("show"); }, isError ? 6000 : 3500);
}

function el (tag, text, cls) {
	const e = document.createElement(tag);
	if (text !== undefined) e.textContent = text;
	if (cls) e.className = cls;
	return e;
}

async function api (cmd, body) {
	const res = await fetch(`/control/api/${cmd}`, {
		method: "POST",
		headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
		body: JSON.stringify(body || {}),
		credentials: "same-origin"
	});
	let data = {};
	try { data = await res.json(); } catch { /* non-JSON error page */ }
	if (!res.ok || !data.ok) {
		if (res.status === 401 && cmd !== "login") { await load(); }
		throw new Error(data.error || `Error ${res.status}`);
	}
	return data;
}

/** Runs a command, shows its message, redraws with the state the server sends back. */
async function run (cmd, body, button) {
	if (busy) return;
	busy = true;
	if (button) button.disabled = true;
	try {
		const data = await api(cmd, body);
		if (data.stock) { state = data; render(); }
		if (data.message) status(data.message);
	} catch (e) {
		status(e.message, true);
	} finally {
		busy = false;
		if (button) button.disabled = false;
		if (state) renderStocks(state.stock); // list-full / first / last buttons stay disabled where they should
	}
}

async function load () {
	const res = await fetch("/control/api/state", { credentials: "same-origin" });
	const data = await res.json();
	if (!data.ok) throw new Error(data.error || "Can't reach the mirror");
	csrf = data.csrf;
	$("login").hidden = data.authed;
	$("app").hidden = !data.authed;
	$("tabbar").hidden = !data.authed;
	document.body.classList.toggle("locked", !data.authed);
	if (data.authed) { state = data; render(); $("page-title").textContent = $(`tab-${tab}`).dataset.title; } else { $("page-title").textContent = "Mirror"; $("pin").focus(); }
}

const TABS = ["screen", "info", "sound", "fun"];
let tab = "screen";

/** Hides a tab (and its button) when the mirror has nothing for it, e.g. no sound card. */
function setTabAvailable (name, on) {
	const btn = document.querySelector(`#tabbar [data-tab="${name}"]`);
	btn.hidden = !on;
	if (!on && tab === name) showTab("screen");
}

function showTab (name, fromTap = false) {
	if (!TABS.includes(name)) name = "screen";
	const btn = document.querySelector(`#tabbar [data-tab="${name}"]`);
	if (btn.hidden) name = "screen";
	if (fromTap && name === tab) { window.scrollTo({ top: 0, behavior: "smooth" }); return; }
	tab = name;
	for (const t of TABS) {
		$(`tab-${t}`).hidden = t !== name;
		document.querySelector(`#tabbar [data-tab="${t}"]`).toggleAttribute("aria-current", t === name);
		if (t === name) document.querySelector(`#tabbar [data-tab="${t}"]`).setAttribute("aria-current", "page");
	}
	if (!$("app").hidden) $("page-title").textContent = $(`tab-${name}`).dataset.title;
	try { localStorage.setItem("mirror-tab", name); } catch { /* private mode */ }
	history.replaceState(null, "", `#${name}`);
	window.scrollTo(0, 0);
}

/** Stocks card: the mirror's list in order (move up/down, remove), an Add box, and favorite chips that toggle. */
function renderStocks (s) {
	const shown = s.list.map((x) => x.symbol);
	const full = shown.length >= s.max;
	$("stocks-title").textContent = `Stocks · ${shown.length} of ${s.max}`;
	const list = $("stock-list");
	list.replaceChildren();
	s.list.forEach((x, i) => {
		const row = el("div", undefined, "stock-row");
		const txt = el("span", undefined, "row-text");
		txt.appendChild(el("span", x.symbol, "stock-sym"));
		if (x.name) txt.appendChild(el("span", x.name, "hint"));
		row.appendChild(txt);
		const btn = (label, aria, action, disabled, cls) => {
			const b = el("button", label, `sq${cls ? ` ${cls}` : ""}`);
			b.type = "button";
			b.disabled = disabled;
			b.setAttribute("aria-label", `${aria} ${x.symbol}`);
			b.addEventListener("click", () => run("stocks", { action, symbol: x.symbol }, b));
			row.appendChild(b);
		};
		btn("▲", "Move up", "up", i === 0);
		btn("▼", "Move down", "down", i === s.list.length - 1);
		btn("✕", "Remove", "remove", s.list.length <= 1, "x");
		list.appendChild(row);
	});
	$("symbol").disabled = full;
	$("stock-add").disabled = full;
	$("stock-hint").textContent = full ? `${s.max} is the most. Remove one to add another.` : "Top of the list = top of the mirror. Favorites: tap to add or remove.";
	const favs = $("favorites");
	favs.replaceChildren();
	for (const f of s.favorites) {
		const on = shown.includes(f);
		const b = el("button", f, on ? "on" : "");
		b.type = "button";
		b.setAttribute("aria-pressed", String(on));
		b.disabled = (!on && full) || (on && shown.length <= 1);
		b.addEventListener("click", () => run("stocks", { action: on ? "remove" : "add", symbol: f }, b));
		favs.appendChild(b);
	}
}

/** Sketch wheel card (Fun tab): show/hide on the mirror, spin, seasons, no repeats. */
function renderWheel (w) {
	$("wheel-group").hidden = !w;
	if (!w) return;
	const show = $("wheel-show");
	show.textContent = w.open ? "Hide wheel" : "Show wheel";
	show.className = w.open ? "on" : "secondary";
	$("wheel-last").textContent = w.last ? `Last spin: ${w.last.name} (S${w.last.season} E${w.last.episode})` : "";
	const seg = $("wheel-seasons");
	if (seg.childElementCount !== w.allSeasons.length) {
		seg.replaceChildren();
		for (const n of w.allSeasons) {
			const b = el("button", `Season ${n}`);
			b.type = "button";
			b.dataset.season = String(n);
			b.addEventListener("click", () => {
				const cur = state.wheel.seasons;
				const next = cur.includes(n) ? cur.filter((x) => x !== n) : [...cur, n];
				run("wheel", { action: "seasons", value: next }, b);
			});
			seg.appendChild(b);
		}
	}
	for (const b of seg.children) b.className = w.seasons.includes(Number(b.dataset.season)) ? "on" : "";
	$("wheel-norepeat").checked = w.noRepeats;
	$("wheel-left").textContent = w.noRepeats ? `${w.left} of ${w.total} left` : `${w.total} sketches`;
	$("wheel-reset").hidden = !w.noRepeats;
}

let openGreeting = null; // the line whose slider is showing

/** Voice greetings card (Sound tab): each line with its chance; tap one to open its slider. A chance you set stays put,
 * the Auto lines split what's left evenly (the mirror does the same sum), and their numbers follow as you drag. */
function renderGreetings (list) {
	$("greeting-group").hidden = !list;
	if (!list) return;
	const pct = (v) => `${Math.round(v * 10) / 10}%`; // one decimal, so they visibly add up
	const count = list.filter((g) => g.set).length;
	$("greeting-summary").textContent = count ? `${count} set by you, ${list.length - count} on Auto` : "All equal";
	const values = new Map();
	$("greeting-list").replaceChildren(...list.map((g) => {
		const isOpen = g.text === openGreeting;
		const row = el("div", undefined, "greeting");
		const head = el("button", undefined, "greeting-head");
		head.type = "button";
		head.setAttribute("aria-expanded", String(isOpen));
		const value = el("span", pct(g.percent), "greeting-pct");
		const tag = el("span", g.set ? "Set by you" : "Auto", `hint greeting-tag${g.set ? " set" : ""}`);
		values.set(g.text, value);
		head.append(el("span", g.text, "row-label"), value, tag);
		head.addEventListener("click", () => { openGreeting = isOpen ? null : g.text; renderGreetings(state.greetings); });
		row.append(head);
		if (!isOpen) return row;

		const others = list.filter((o) => o !== g);
		const autos = others.filter((o) => !o.set);
		const body = el("div", undefined, "greeting-body");
		if (!autos.length) { // the last Auto line can't be set: there would be nothing to take up the difference
			body.append(el("p", "This one gets what's left. To set it, put another greeting back to Auto first.", "hint"));
		} else {
			const room = Math.max(0, 100 - others.filter((o) => o.set).reduce((n, o) => n + o.percent, 0));
			const slider = el("input");
			slider.type = "range";
			slider.min = "0"; slider.max = "100"; slider.step = "5";
			slider.value = String(g.percent);
			slider.setAttribute("aria-label", `Chance of ${g.text}`);
			slider.addEventListener("input", () => {
				if (Number(slider.value) > room) slider.value = String(room); // the other set lines keep theirs
				const v = Number(slider.value);
				value.textContent = pct(v);
				tag.textContent = "Set by you";
				tag.classList.add("set");
				for (const o of autos) values.get(o.text).textContent = pct((room - v) / autos.length);
			});
			slider.addEventListener("change", async () => {
				await run("greetings", { text: g.text, percent: Number(slider.value) }, slider);
				renderGreetings(state.greetings); // also puts the numbers back if the change was refused
			});
			body.append(slider);
		}
		if (g.set) {
			const auto = el("button", "Back to Auto", "secondary wide");
			auto.type = "button";
			auto.addEventListener("click", () => run("greetings", { text: g.text, percent: null }, auto));
			body.append(auto);
		}
		row.append(body);
		return row;
	}));
	$("greeting-reset").hidden = !list.some((g) => g.set);
}

/** API usage card: each limit with its bar, plus the starting credit / budget form. */
function renderUsage (u) {
	$("usage-group").hidden = !u;
	if (!u) return;
	const box = $("usage-limits");
	box.replaceChildren();
	if (!u.limits.length) box.appendChild(el("p", `Claude this month: about $${u.month.toFixed(2)}. Enter your balance to see what's left.`, "hint"));
	for (const l of u.limits) {
		const row = el("div", undefined, "usage-limit");
		row.appendChild(el("span", l.label, "row-label"));
		row.appendChild(el("span", `${Math.round(l.pct)}%`, "value"));
		const bar = el("div", undefined, "bar");
		bar.appendChild(el("span")).style.width = `${Math.min(100, l.pct)}%`;
		row.appendChild(bar);
		row.appendChild(el("span", l.text, "hint"));
		box.appendChild(row);
	}
	if (u.voiceError) box.appendChild(el("p", `ElevenLabs credits unavailable: ${u.voiceError}`, "hint"));
	$("usage-note").textContent = `${u.estimated ? "Claude spend is estimated from the mirror's own requests." : "Claude spend comes from Anthropic's cost report."} Enter the balance your Anthropic billing page shows and its date; update it when you add credit.`;
	const form = $("usage-form");
	if (!form.contains(document.activeElement)) {
		$("usage-balance").value = u.balance ?? "";
		$("usage-since").value = u.since ?? "";
		$("usage-budget").value = u.budget ?? "";
	}
}

function render () {
	renderStocks(state.stock);

	const teams = $("teams");
	teams.replaceChildren();
	for (const t of state.teams) {
		const row = el("div", undefined, "team");
		const open = el("button", t.name, state.detail && state.detail.team === t.key ? "on" : "");
		open.type = "button";
		open.addEventListener("click", () => run("team", { action: "open", team: t.key }, open));
		row.appendChild(open);
		if (t.standings.length <= 1) row.appendChild(el("span", t.standings[t.choice] || "", "hint"));
		if (t.standings.length > 1) {
			const seg = el("div", undefined, "seg");
			t.standings.forEach((label, i) => {
				const b = el("button", label, i === t.choice ? "on" : "");
				b.type = "button";
				b.addEventListener("click", () => run("standings", { team: t.key, choice: i }, b));
				seg.appendChild(b);
			});
			row.appendChild(seg);
		}
		teams.appendChild(row);
	}

	$("offseason-row").hidden = !state.sports;
	if (state.sports) {
		$("offseason").checked = state.sports.hideOffseason;
		$("offseason-hint").textContent = `Back ${state.sports.leadDays} days before the next game.`;
	}
	$("fantasy-row").hidden = !state.fantasy;
	$("fantasy-open").className = state.detail && state.detail.fantasy ? "on" : "";
	$("news").checked = state.news.enabled;
	const hasVolume = state.sounds.volume !== null && state.sounds.volume !== undefined;
	$("egg").hidden = !state.egg;
	const al = $("anim-list");
	if (al.childElementCount !== (state.animations || []).length) {
		al.replaceChildren();
		for (const a of state.animations || []) {
			const b = el("button", a.label);
			b.type = "button";
			b.addEventListener("click", () => run("animation", { name: a.name }, b));
			al.appendChild(b);
		}
	}
	setTabAvailable("sound", state.sounds.events.length > 0 || hasVolume || Boolean(state.greetings));
	$("anim-group").hidden = !(state.animations || []).length;
	renderWheel(state.wheel);
	renderGreetings(state.greetings);
	setTabAvailable("fun", (state.animations || []).length > 0 || Boolean(state.wheel));
	$("sound-cues").hidden = !state.sounds.events.length;
	$("volume-row").hidden = !hasVolume;
	if (hasVolume && document.activeElement !== $("volume")) $("volume").value = String(state.sounds.volume);
	$("volume-val").textContent = hasVolume ? `${$("volume").value}%` : "";
	$("sounds").checked = state.sounds.enabled;
	$("sounds-quiet").textContent = state.sounds.quiet || "";
	const sel = $("sound-event");
	if (sel.options.length !== state.sounds.events.length) {
		sel.replaceChildren(...state.sounds.events.map((e) => { const o = el("option", e); o.value = e; return o; }));
	}
	const hide = $("hide-list");
	hide.replaceChildren();
	for (const w of state.news.hide) {
		const b = el("button", `${w} ×`);
		b.type = "button";
		b.setAttribute("aria-label", `Stop hiding ${w}`);
		b.addEventListener("click", () => run("news", { hide: state.news.hide.filter((x) => x !== w) }, b));
		hide.appendChild(b);
	}
	renderUsage(state.usage);
	if (document.activeElement !== $("brightness")) $("brightness").value = String(state.brightness);
	$("brightness-val").textContent = `${$("brightness").value}%`;
	const bg = state.background;
	$("bg-group").hidden = !bg;
	if (bg) {
		const scenes = [{ name: null, label: "Off" }, ...bg.scenes];
		$("bg-list").replaceChildren(...scenes.map((sc) => {
			const b = el("button", sc.label, sc.name === bg.scene ? "on" : "");
			b.type = "button";
			b.addEventListener("click", () => run("background", { scene: sc.name }, b));
			return b;
		}));
		$("bg-level-row").hidden = !bg.scene;
		if (document.activeElement !== $("bg-level")) $("bg-level").value = String(bg.level);
		$("bg-level-val").textContent = `${$("bg-level").value}%`;
	}
	renderPhoto(state.photo);
	$("wifi-group").hidden = !(state.wifi && state.wifi.available);
	$("wifi").checked = Boolean(state.wifi && state.wifi.visible);
}

/** Photos card: a tile per photo (tap = show it, ✕ = remove), Add photos, and with 2+ photos a slideshow switch. */
function renderPhoto (p) {
	$("photo-group").hidden = !p;
	if (!p) return;
	$("photo-title").textContent = p.ids.length ? `Photos · ${p.ids.length} of ${p.max}` : "Photos";
	$("photo-list").replaceChildren(...p.ids.map((id) => {
		const tile = el("div", undefined, `photo-tile${id === p.current && !p.slideshow ? " on" : ""}`);
		const show = el("button");
		show.type = "button";
		show.setAttribute("aria-label", "Show this photo");
		const img = el("img");
		img.src = `/control/api/photo/${id}`;
		img.alt = "";
		show.appendChild(img);
		show.addEventListener("click", () => run("photo", { action: "show", id }, show));
		const it = p.items.find((i) => i.id === id);
		const keep = el("select");
		keep.setAttribute("aria-label", "Keep this photo for");
		for (const d of p.keepChoices) {
			const o = el("option", keepLabel(d, it));
			o.value = String(d);
			o.selected = it && it.keep === d;
			keep.appendChild(o);
		}
		keep.addEventListener("change", () => run("photo", { action: "keep", id, value: Number(keep.value) }, keep));
		const x = el("button", "✕", "x");
		x.type = "button";
		x.setAttribute("aria-label", "Remove this photo");
		x.addEventListener("click", () => run("photo", { action: "remove", id }, x));
		tile.append(show, x, keep);
		return tile;
	}));
	$("photo-pick").classList.toggle("full", p.ids.length >= p.max);
	$("remove-all-rows").hidden = !p.ids.length;
	if (!p.ids.length) confirmRemoveAll(false);
	$("slideshow-rows").hidden = p.ids.length < 2;
	$("slideshow").checked = p.slideshow;
	$("seconds-row").hidden = !p.slideshow;
	const sec = $("seconds");
	[sec.min, sec.max] = p.range.map(String);
	if (document.activeElement !== sec) sec.value = String(p.seconds);
	$("seconds-val").textContent = `${sec.value} s`;
}

/** "29 d left" for the selected keep time (it still has to fit under a thumbnail), plain names for the other choices. */
function keepLabel (days, item) {
	const name = days ? ({ 1: "1 day", 7: "1 week", 365: "1 year" }[days] || `${days} days`) : "Forever";
	if (!item || item.keep !== days || item.expires === null) return name;
	const left = Math.max(0, item.expires - Date.now()) / 3600e3;
	return `${left < 24 ? `${Math.ceil(left)} h` : `${Math.ceil(left / 24)} d`} left`;
}

function confirmRemoveAll (on) {
	$("remove-all").hidden = on;
	$("remove-all-confirm").hidden = !on;
}

const PHOTO_MAX_SIDE = 1280; // px; the mirror shows it at most ~900 px tall
/** Shrinks and re-encodes the picked image to a JPEG (also drops its location and other metadata). */
async function shrinkPhoto (file) {
	const url = URL.createObjectURL(file);
	try {
		const img = new Image();
		img.src = url;
		await img.decode(); // browsers apply the camera's rotation here
		const k = Math.min(1, PHOTO_MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
		const canvas = document.createElement("canvas");
		canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
		canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
		canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
		const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
		if (!blob) throw new Error();
		return blob;
	} catch { throw new Error("Couldn't read that image. Try another photo."); } finally { URL.revokeObjectURL(url); }
}

/** Shrinks and sends each picked photo in turn; the last one sent is the one on the mirror. */
async function uploadPhotos (files) {
	if (!files.length || busy) return;
	busy = true;
	$("photo-pick").classList.add("busy");
	let sent = 0;
	try {
		for (const file of files) {
			status(files.length > 1 ? `Sending photo ${sent + 1} of ${files.length}…` : "Sending photo…");
			const res = await fetch("/control/api/photo", { method: "POST", headers: { "Content-Type": "image/jpeg", "X-CSRF-Token": csrf }, body: await shrinkPhoto(file), credentials: "same-origin" });
			let data = {};
			try { data = await res.json(); } catch { /* non-JSON error page */ }
			if (!res.ok || !data.ok) throw new Error(data.error || `Error ${res.status}`);
			state = data; render(); sent++;
		}
		status(sent > 1 ? `${sent} photos added.` : "Photo on the mirror.");
	} catch (e) {
		status(sent ? `${sent} added. ${e.message}` : e.message, true);
	} finally {
		busy = false;
		$("photo-pick").classList.remove("busy");
		$("photo-file").value = "";
	}
}

document.addEventListener("DOMContentLoaded", () => {
	$("login-form").addEventListener("submit", async (e) => {
		e.preventDefault();
		try {
			const d = await api("login", { pin: $("pin").value });
			$("pin").value = "";
			csrf = d.csrf;
			await load();
		} catch (err) { status(err.message, true); }
	});
	$("stock-form").addEventListener("submit", (e) => {
		e.preventDefault();
		const v = $("symbol").value.trim();
		if (!/^[A-Za-z]{1,5}([.-][A-Za-z]{1,2})?$/.test(v)) { status("Use a ticker like AAPL, SPY or BRK.B.", true); return; }
		status(`Checking ${v.toUpperCase()}…`);
		run("stocks", { action: "add", symbol: v }, e.submitter).then(() => { if (!$("status").classList.contains("err")) $("symbol").value = ""; });
	});
	$("team-close").addEventListener("click", async (e) => {
		const b = e.currentTarget;
		await run("team", { action: "close" }, b);
		if (state && state.fantasy) await run("fantasy", { action: "close" }, b);
	});
	$("fantasy-open").addEventListener("click", (e) => run("fantasy", { action: "open" }, e.currentTarget));
	$("offseason").addEventListener("change", (e) => run("sports", { hideOffseason: e.currentTarget.checked }));
	$("news").addEventListener("change", (e) => run("news", { enabled: e.currentTarget.checked }));
	$("hide-form").addEventListener("submit", (e) => {
		e.preventDefault();
		const w = $("hide-word").value.trim().replace(/\s+/g, " ");
		if (!/^[\p{L}\p{N}][\p{L}\p{N} .'’&-]{1,29}$/u.test(w)) { status("Use a word or short phrase (2–30 letters or numbers).", true); return; }
		run("news", { hide: [...state.news.hide, w] }, e.submitter).then(() => { if (!$("status").classList.contains("err")) $("hide-word").value = ""; });
	});
	$("usage-open").addEventListener("click", (e) => run("usage", { action: "open" }, e.currentTarget));
	$("usage-form").addEventListener("submit", (e) => {
		e.preventDefault();
		const v = (id) => $(id).value.trim().replace(/^\$/, "");
		run("usage", { action: "set", balance: v("usage-balance") || null, since: $("usage-since").value || null, budget: v("usage-budget") || null }, e.submitter);
	});
	for (const b of document.querySelectorAll("[data-screen]")) {
		b.addEventListener("click", () => run("screen", { action: b.dataset.screen }, b));
	}
	$("volume").addEventListener("input", (e) => { $("volume-val").textContent = `${e.currentTarget.value}%`; });
	$("volume").addEventListener("change", (e) => run("volume", { value: Number(e.currentTarget.value) }));
	$("egg").addEventListener("click", (e) => run("egg", {}, e.currentTarget));
	$("wheel-show").addEventListener("click", (e) => run("wheel", { action: state && state.wheel && state.wheel.open ? "close" : "open" }, e.currentTarget));
	$("wheel-spin").addEventListener("click", (e) => {
		const b = e.currentTarget;
		run("wheel", { action: "spin" }, b);
		setTimeout(() => { if (!document.hidden) load().catch(() => {}); }, 6600); // show where it landed
	});
	$("wheel-norepeat").addEventListener("change", (e) => run("wheel", { action: "no_repeats", value: e.currentTarget.checked }));
	$("greeting-reset").addEventListener("click", (e) => run("greetings", { reset: true }, e.currentTarget));
	$("wheel-reset").addEventListener("click", (e) => run("wheel", { action: "reset" }, e.currentTarget));
	for (const b of document.querySelectorAll("#tabbar [data-tab]")) b.addEventListener("click", () => showTab(b.dataset.tab, true));
	showTab((location.hash || "").slice(1) || localStorage.getItem("mirror-tab") || "screen");
	// Coming back to the page (phone unlocked, app switched back): pick up changes made elsewhere.
	document.addEventListener("visibilitychange", () => { if (!document.hidden && state) load().catch(() => {}); });
	$("brightness").addEventListener("input", (e) => { $("brightness-val").textContent = `${e.currentTarget.value}%`; });
	$("sounds").addEventListener("change", (e) => run("sounds", { enabled: e.currentTarget.checked }));
	$("sound-test").addEventListener("submit", (e) => { e.preventDefault(); run("sounds", { test: $("sound-event").value }, e.submitter); });
	$("photo-file").addEventListener("change", (e) => uploadPhotos([...e.currentTarget.files]));
	$("remove-all").addEventListener("click", () => confirmRemoveAll(true));
	$("remove-all-cancel").addEventListener("click", () => confirmRemoveAll(false));
	$("remove-all-yes").addEventListener("click", (e) => run("photo", { action: "remove_all" }, e.currentTarget).then(() => confirmRemoveAll(false)));
	$("slideshow").addEventListener("change", (e) => run("photo", { action: "slideshow", value: e.currentTarget.checked }));
	$("seconds").addEventListener("input", (e) => { $("seconds-val").textContent = `${e.currentTarget.value} s`; });
	$("seconds").addEventListener("change", (e) => run("photo", { action: "seconds", value: Number(e.currentTarget.value) }));
	$("wifi").addEventListener("change", (e) => run("screen", { action: "wifi", value: e.currentTarget.checked }));
	$("bg-level").addEventListener("input", (e) => { $("bg-level-val").textContent = `${e.currentTarget.value}%`; });
	$("bg-level").addEventListener("change", (e) => run("background", { level: Number(e.currentTarget.value) }));
	$("brightness").addEventListener("change", (e) => run("screen", { action: "brightness", value: Number(e.currentTarget.value) }));
	load().catch((e) => status(e.message, true));
});
