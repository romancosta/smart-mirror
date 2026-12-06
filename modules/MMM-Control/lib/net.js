/* The address a phone should open, and its QR code. */
"use strict";

const os = require("node:os");

const PRIVATE = [/^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./];

/** First private IPv4 address, preferring Wi-Fi then Ethernet (an IP works on phones that can't resolve .local). */
function lanAddress (ifaces = os.networkInterfaces()) {
	const order = (n) => (/^wl/.test(n) ? 0 : /^(eth|en)/.test(n) ? 1 : 2);
	for (const name of Object.keys(ifaces).sort((a, b) => order(a) - order(b))) {
		for (const a of ifaces[name] || []) {
			if ((a.family === "IPv4" || a.family === 4) && !a.internal && PRIVATE.some((r) => r.test(a.address))) return a.address;
		}
	}
	return null;
}

/** @returns {{url: string, label: string}} url goes in the QR code; label is printed under it. */
function controlUrls ({ publicUrl, port = 8080, hostname = os.hostname(), ifaces } = {}) {
	const label = `${hostname}.local:${port}/control`;
	if (publicUrl) return { url: publicUrl, label };
	const ip = lanAddress(ifaces);
	return { url: `http://${ip || `${hostname}.local`}:${port}/control`, label };
}

/** QR code as rows of "1"/"0" (drawn on the mirror with SVG rects; no HTML strings involved). */
function qrRows (text, QRCode = require("qrcode")) {
	const m = QRCode.create(text, { errorCorrectionLevel: "M" }).modules;
	const rows = [];
	for (let r = 0; r < m.size; r++) {
		let row = "";
		for (let c = 0; c < m.size; c++) row += m.get(r, c) ? "1" : "0";
		rows.push(row);
	}
	return rows;
}

module.exports = { lanAddress, controlUrls, qrRows };
