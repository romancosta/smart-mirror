// Screenshot a running MagicMirror (server-only mode) at portrait 1080x1920.
//   node scripts/dev/screenshot.js [url] [out.png] [waitMs]
const { chromium } = require("playwright");
(async () => {
	const url = process.argv[2] || "http://localhost:8080";
	const out = process.argv[3] || "screenshots/latest.png";
	const wait = Number(process.argv[4] || 15000);
	const browser = await chromium.launch();
	const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
	page.on("console", (m) => { if (m.type() === "error") console.error("[browser]", m.text()); });
	await page.goto(url, { waitUntil: "load" });
	await page.waitForTimeout(wait); // let modules fetch + animate in
	await page.screenshot({ path: out });
	await browser.close();
	console.log("saved", out);
})();
