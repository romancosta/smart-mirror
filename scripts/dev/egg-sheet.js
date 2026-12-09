// Contact sheets for the MMM-Egg acts: node scripts/dev/egg-sheet.js [act ...]  → screenshots/egg-loose-<act>.png
// Each sheet: one row of the opinion's stroll (the reference for "loose") on top, then 12 evenly spaced on-screen frames of the act.
const path = require("node:path");
const { chromium } = require("playwright");
const root = path.join(__dirname, "..", "..");
const mod = (f) => path.join(root, "modules", "MMM-Egg", f);

const u = 420 / 116;
const C = { screenW: 1080, screenH: 1920, H: 420, u, top: 750, groundY: 750 + 112 * u, speed: 190, pause: 0.5, turn: 0.45, raise: 0.3, hold: 0.9, lower: 0.3, cartwheelSpeed: 460 };
const ACTS = ["panic", "sprint", "runby", "wipeout", "parabike", "moonwalk", "pogo", "skate", "peekaboo"];

(async () => {
	const want = process.argv.slice(2).length ? process.argv.slice(2) : ACTS;
	const browser = await chromium.launch();
	const page = await browser.newPage({ viewport: { width: 1320, height: 900 }, deviceScaleFactor: 1 });
	await page.setContent("<body style='margin:0;background:#000'></body>");
	await page.addScriptTag({ path: mod("pose.js") });
	await page.addScriptTag({ path: mod("acts.js") });
	for (const kind of want) {
		await page.evaluate(({ kind, C }) => {
			const NS = "http://www.w3.org/2000/svg";
			const cell = (label, prims, tf = "") => {
				const svg = document.createElementNS(NS, "svg");
				svg.setAttribute("viewBox", "-40 -112 80 116"); svg.setAttribute("width", 220); svg.setAttribute("height", 319);
				svg.style.cssText = "background:#000;outline:1px solid #222";
				const g = document.createElementNS(NS, "g"); g.setAttribute("transform", tf); svg.appendChild(g);
				const ground = document.createElementNS(NS, "line"); [["x1", -40], ["x2", 40], ["y1", 0], ["y2", 0], ["stroke", "#333"], ["stroke-width", 0.5]].forEach(([k, v]) => ground.setAttribute(k, v)); svg.appendChild(ground);
				for (const p of prims) { const e = document.createElementNS(NS, p.tag); for (const k in p.a) e.setAttribute(k, p.a[k]); g.appendChild(e); }
				const tx = document.createElementNS(NS, "text"); tx.textContent = label; [["x", -38], ["y", -104], ["fill", "#888"], ["font-size", 5], ["font-family", "monospace"]].forEach(([k, v]) => tx.setAttribute(k, v)); svg.appendChild(tx);
				return svg;
			};
			document.body.innerHTML = ""; const grid = document.createElement("div");
			grid.style.cssText = "display:grid;grid-template-columns:repeat(6,220px);width:1320px"; document.body.appendChild(grid);
			for (let i = 0; i < 6; i++) grid.appendChild(cell(i ? "" : "opinion stroll (reference)", EggPose.skeleton({ view: "side", phase: i * Math.PI / 3 + 0.4, amp: 1, raise: 0 }).prims));
			const a = EggActs.make(kind, C);
			const on = []; // frames where he is in view and drawn
			for (let t = 0; t < a.duration; t += 1 / 60) { const f = a.render(t); if (!f.done && f.prims.length && f.x > -0.2 * C.H && f.x < C.screenW + 0.2 * C.H) on.push(t); }
			for (let i = 0; i < 12; i++) {
				const t = on[Math.min(on.length - 1, Math.round((i + 0.5) * on.length / 12 - 0.5))]; const f = a.render(t);
				const tf = `${f.rot ? `rotate(${f.rot} 0 ${f.pivot || 0}) ` : ""}scale(${f.sx === undefined ? 1 : f.sx} 1)`;
				grid.appendChild(cell(`${kind} t=${t.toFixed(2)}`, f.prims, tf));
			}
		}, { kind, C });
		const out = path.join(root, "screenshots", `egg-loose-${kind}.png`);
		await page.screenshot({ path: out, fullPage: true });
		console.log(out);
	}
	await browser.close();
})();
