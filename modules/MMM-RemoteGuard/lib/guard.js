/* Express middleware that limits MMM-Remote-Control's web-UI routes to harmless actions.
 * Why: Remote-Control's `secureEndpoints` only protects /api/*. Its web-UI routes (/remote, /post) have no key check,
 * and expose SAVE/POST config (rewrites config.js, which Node executes), INSTALL (git clone + npm install), UPDATE,
 * SHUTDOWN, REBOOT, COMMAND... i.e. code execution for anyone who can reach port 8080. We allow only an explicit list. */
"use strict";

// What a phone needs: show/hide modules, monitor on/off, brightness, refresh, restart (pm2 brings it back), alerts.
const ALLOWED_ACTIONS = new Set([
	"SHOW", "HIDE", "TOGGLE", "MONITORON", "MONITOROFF", "MONITORTOGGLE", "MONITORSTATUS", "USER_PRESENCE",
	"BRIGHTNESS", "TEMP", "ZOOM", "REFRESH", "RESTART", "MODULE_DATA", "MANAGE_CLASSES", "SHOW_ALERT", "HIDE_ALERT", "GET_CHANGELOG"
]);

/** @returns {boolean} true if this request may reach Remote-Control */
function isAllowed (req) {
	// Inside app.use("/remote", fn) Express strips the mount point from req.path, so rebuild the full path.
	const path = `${req.baseUrl || ""}${req.path || ""}`.replace(/\/+$/, "").toLowerCase();
	if (path === "/post") return false; // writes config.js
	if (path === "/remote") {
		const a = req.query && req.query.action;
		return typeof a === "string" && ALLOWED_ACTIONS.has(a); // arrays/missing/unknown actions are refused
	}
	return true;
}

function middleware (req, res, next) {
	if (isAllowed(req)) return next();
	res.status(403).json({ success: false, message: "Blocked by the mirror's security guard (MMM-RemoteGuard): use SSH for this." });
}

module.exports = { ALLOWED_ACTIONS, isAllowed, middleware };
