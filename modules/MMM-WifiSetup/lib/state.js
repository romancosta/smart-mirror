/* Reads the state file published by scripts/comitup-callback and turns it into a banner model. Pure functions. */
"use strict";

const fs = require("node:fs");

/** @returns {{state:string, ssid:string, password:string, portal:string, updated:string}|null} */
function parseState (text) {
	let j;
	try { j = JSON.parse(text); } catch { return null; }
	if (!j || typeof j !== "object" || !["HOTSPOT", "CONNECTING", "CONNECTED"].includes(j.state)) return null;
	return { state: j.state, ssid: String(j.ssid || ""), password: String(j.password || ""), portal: String(j.portal || "http://10.41.0.1"), updated: String(j.updated || "") };
}

function readState (file) {
	try { return parseState(fs.readFileSync(file, "utf8")); } catch { return null; }
}

/** Banner only while the setup hotspot is up; nothing at all otherwise (missing file = comitup not installed/running). */
function view (parsed, { showPassword = true } = {}) {
	if (!parsed || parsed.state !== "HOTSPOT" || !parsed.ssid) return { active: false };
	return {
		active: true,
		title: "WI-FI SETUP",
		step1: `On your phone, join the Wi-Fi network  ${parsed.ssid}`,
		password: showPassword && parsed.password ? `Password: ${parsed.password}` : null,
		step2: `Then open  ${parsed.portal.replace(/^https?:\/\//, "")}  and pick your network`
	};
}

module.exports = { parseState, readState, view };
