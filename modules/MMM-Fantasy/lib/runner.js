/* Runs the Python wrapper (fantasy-basketball-gm model) and returns its JSON. */
"use strict";

const { execFile } = require("node:child_process");
const path = require("node:path");
const os = require("node:os");

const WRAPPER = path.join(__dirname, "..", "python", "matchup_json.py");
const expandHome = (p) => (p.startsWith("~") ? path.join(os.homedir(), p.slice(1)) : p);

/**
 * @param {object} cfg {pythonBin, fbgmDir, leagueId, teamId, season, winProb, requestTimeout, command?}
 *   `command` (array) replaces the python invocation entirely: tests use it to inject a stub.
 * @returns {Promise<object>} parsed JSON with ok:true; rejects with a short message otherwise
 */
function runMatchup (cfg, { env = process.env, now = new Date(), seasonFor } = {}) {
	const season = cfg.season === "auto" || !cfg.season ? seasonFor(now) : cfg.season;
	const args = ["--fbgm-dir", expandHome(cfg.fbgmDir), "--league-id", String(cfg.leagueId), "--team-id", String(cfg.teamId), "--season", String(season)];
	if (cfg.winProb) args.push("--win-prob");
	const [bin, ...pre] = cfg.command || [cfg.pythonBin, WRAPPER];
	return new Promise((resolve, reject) => {
		execFile(bin, [...pre, ...args], { timeout: cfg.requestTimeout, maxBuffer: 4 * 1024 * 1024, env }, (err, stdout, stderr) => {
			const line = String(stdout || "").trim().split("\n").filter(Boolean).pop() || "";
			let json = null;
			try { json = JSON.parse(line); } catch { /* handled below */ }
			if (err && err.killed) return reject(new Error(`timed out after ${Math.round(cfg.requestTimeout / 1000)}s`));
			if (json && json.error) return reject(new Error(json.error));
			if (err) return reject(new Error(`${err.code === "ENOENT" ? `${bin} not found` : `exit ${err.code}`}${stderr ? `: ${String(stderr).trim().split("\n").pop().slice(0, 160)}` : ""}`));
			if (!json || !json.ok || !json.me || !json.opp) return reject(new Error("unexpected output from the matchup script"));
			resolve(json);
		});
	});
}

module.exports = { runMatchup, expandHome, WRAPPER };
