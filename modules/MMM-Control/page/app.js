/* Phone page logic. Every piece of text from the server is set with textContent (never parsed as HTML). */
"use strict";

const $ = (id) => document.getElementById(id);
let csrf = "";
let state = null;
let busy = false;

function status (msg, isError = false) {
	const s = $("status");
	s.textContent = msg || "";
	s.className = isError ? "status err" : "status";
	if (msg && !isError) setTimeout(() => { if (s.textContent === msg) s.textContent = ""; }, 4000);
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
	}
}

async function load () {
	const res = await fetch("/control/api/state", { credentials: "same-origin" });
	const data = await res.json();
	if (!data.ok) throw new Error(data.error || "Can't reach the mirror");
	csrf = data.csrf;
	$("login").hidden = data.authed;
	$("app").hidden = !data.authed;
	if (data.authed) { state = data; render(); } else { $("pin").focus(); }
}

function render () {
	const s = state.stock;
	$("stock-current").textContent = s.symbol;
	$("stock-name").textContent = s.name || (s.isDefault ? "default from config" : "");
	const starred = s.favorites.includes(s.symbol);
	$("star").textContent = starred ? "★" : "☆";
	$("star").setAttribute("aria-pressed", String(starred));

	const favs = $("favorites");
	favs.replaceChildren();
	for (const f of s.favorites) {
		const b = el("button", f, f === s.symbol ? "on" : "");
		b.type = "button";
		b.addEventListener("click", () => f !== s.symbol && run("stock", { symbol: f }, b));
		favs.appendChild(b);
	}

	const teams = $("teams");
	teams.replaceChildren();
	for (const t of state.teams) {
		const row = el("div", undefined, "team");
		const open = el("button", t.name, state.detail && state.detail.team === t.key ? "on" : "");
		open.type = "button";
		open.addEventListener("click", () => run("team", { action: "open", team: t.key }, open));
		row.appendChild(open);
		row.appendChild(el("span", t.standings[t.choice] || "", "dim"));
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

	$("fantasy-row").hidden = !state.fantasy;
	$("fantasy-open").className = state.detail && state.detail.fantasy ? "on" : "";
	$("news").checked = state.news.enabled;
	const hasVolume = state.sounds.volume !== null && state.sounds.volume !== undefined;
	$("egg").hidden = !state.egg;
	$("menu-btn").hidden = !(state.animations || []).length;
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
	$("sounds-section").hidden = !state.sounds.events.length && !hasVolume;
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
	$("brightness").value = String(state.brightness);
	$("qr").checked = state.qr !== false;
	$("wifi-row").hidden = !(state.wifi && state.wifi.available);
	$("wifi").checked = Boolean(state.wifi && state.wifi.visible);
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
		run("stock", { symbol: v }, e.submitter).then(() => { if (!$("status").classList.contains("err")) $("symbol").value = ""; });
	});
	$("star").addEventListener("click", () => {
		const s = state.stock;
		run("favorite", { symbol: s.symbol, on: !s.favorites.includes(s.symbol) }, $("star"));
	});
	$("team-close").addEventListener("click", async (e) => {
		const b = e.currentTarget;
		await run("team", { action: "close" }, b);
		if (state && state.fantasy) await run("fantasy", { action: "close" }, b);
	});
	$("fantasy-open").addEventListener("click", (e) => run("fantasy", { action: "open" }, e.currentTarget));
	$("news").addEventListener("change", (e) => run("news", { enabled: e.currentTarget.checked }));
	$("hide-form").addEventListener("submit", (e) => {
		e.preventDefault();
		const w = $("hide-word").value.trim().replace(/\s+/g, " ");
		if (!/^[\p{L}\p{N}][\p{L}\p{N} .'’&-]{1,29}$/u.test(w)) { status("Use a word or short phrase (2–30 letters or numbers).", true); return; }
		run("news", { hide: [...state.news.hide, w] }, e.submitter).then(() => { if (!$("status").classList.contains("err")) $("hide-word").value = ""; });
	});
	for (const b of document.querySelectorAll("[data-screen]")) {
		b.addEventListener("click", () => run("screen", { action: b.dataset.screen }, b));
	}
	$("volume").addEventListener("input", (e) => { $("volume-val").textContent = `${e.currentTarget.value}%`; });
	$("volume").addEventListener("change", (e) => run("volume", { value: Number(e.currentTarget.value) }));
	$("egg").addEventListener("click", (e) => run("egg", {}, e.currentTarget));
	// Menu sidebar: Menu → Settings → Animations.
	const pages = { main: "Menu", settings: "Settings", animations: "Animations" };
	const back = { settings: "main", animations: "settings" };
	let page = "main";
	const show = (p) => {
		page = p;
		$("menu-title").textContent = pages[p];
		$("menu-main").hidden = p !== "main"; $("menu-settings-page").hidden = p !== "settings"; $("menu-animations-page").hidden = p !== "animations";
		$("menu-back").hidden = p === "main";
	};
	const open = (on) => { $("menu").hidden = !on; $("scrim").hidden = !on; $("menu-btn").setAttribute("aria-expanded", String(on)); if (on) show("main"); };
	$("menu-btn").addEventListener("click", () => open(true));
	$("menu-close").addEventListener("click", () => open(false));
	$("scrim").addEventListener("click", () => open(false));
	$("menu-back").addEventListener("click", () => show(back[page] || "main"));
	$("menu-settings").addEventListener("click", () => show("settings"));
	$("menu-animations").addEventListener("click", () => show("animations"));
	$("sounds").addEventListener("change", (e) => run("sounds", { enabled: e.currentTarget.checked }));
	$("sound-test").addEventListener("submit", (e) => { e.preventDefault(); run("sounds", { test: $("sound-event").value }, e.submitter); });
	$("wifi").addEventListener("change", (e) => run("screen", { action: "wifi", value: e.currentTarget.checked }));
	$("qr").addEventListener("change", (e) => run("screen", { action: "qr", value: e.currentTarget.checked }));
	$("brightness").addEventListener("change", (e) => run("screen", { action: "brightness", value: Number(e.currentTarget.value) }));
	load().catch((e) => status(e.message, true));
});
