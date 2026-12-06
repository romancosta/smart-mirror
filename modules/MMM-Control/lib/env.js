/* Minimal .env reader (no dependency). Real environment variables win over the file. */
"use strict";

const fs = require("node:fs");

function parseEnv (text) {
	const out = {};
	for (const line of String(text).split(/\r?\n/)) {
		const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
		if (!m || line.trim().startsWith("#")) continue;
		out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
	}
	return out;
}

function loadEnv (files, env = process.env) {
	const merged = {};
	for (const f of files) {
		try { Object.assign(merged, parseEnv(fs.readFileSync(f, "utf8"))); } catch { /* optional */ }
	}
	return { ...merged, ...Object.fromEntries(Object.entries(env).filter(([, v]) => v)) };
}

module.exports = { parseEnv, loadEnv };
