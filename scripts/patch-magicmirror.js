#!/usr/bin/env node
// Small fixes to the pinned MagicMirror² that upstream doesn't have yet. Idempotent; run by setup-magicmirror.sh.
//   usage: node scripts/patch-magicmirror.js [MM_DIR]
//
// weathergov: if Wi-Fi isn't up yet at boot, the provider's first initialize() fails and schedules its own retry,
// but node_helper has already called start() on a provider with no fetcher. The retry then builds the fetcher and
// nothing ever starts it, so the weather stays blank until MagicMirror is restarted (seen 2026-12-18 after a power-on).
// Patch: a successful retry starts the fetcher itself.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const MARK = "[smart-mirror patch]";
const PATCHES = [
	{
		file: "defaultmodules/weather/providers/weathergov.js",
		find: "\t\t\tthis.#initializeFetcher();\n\t\t\tthis.initRetryCount = 0; // Reset on success",
		replace: `\t\t\tthis.#initializeFetcher();\n\t\t\tif (this.initRetryCount > 0) this.fetcher.startPeriodicFetch(0); // ${MARK} start() already ran during the failed first try\n\t\t\tthis.initRetryCount = 0; // Reset on success`
	}
];

function applyPatches (mmDir, log = console.log) {
	const results = [];
	for (const p of PATCHES) {
		const file = path.join(mmDir, p.file);
		let src;
		try { src = fs.readFileSync(file, "utf8"); } catch { results.push([p.file, "missing"]); continue; }
		if (src.includes(MARK)) { results.push([p.file, "already"]); continue; }
		if (!src.includes(p.find)) { results.push([p.file, "no-match"]); log(`patch-magicmirror: ${p.file} changed upstream; patch skipped (check whether it's still needed)`); continue; }
		fs.writeFileSync(file, src.replace(p.find, p.replace));
		results.push([p.file, "applied"]);
		log(`patch-magicmirror: patched ${p.file}`);
	}
	return results;
}

if (require.main === module) applyPatches(process.argv[2] || path.join(require("node:os").homedir(), "MagicMirror"));

module.exports = { applyPatches, PATCHES, MARK };
