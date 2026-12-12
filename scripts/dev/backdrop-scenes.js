// Dev only: regenerates MMM-Backdrop's scene layers (1080x1920 SVGs). Which layers move, and how, is in MMM-Backdrop/lib/scenes.js.
//   node scripts/dev/backdrop-scenes.js [outDir]
const fs = require("fs");
const out = process.argv[2] || require("path").join(__dirname, "../../modules/MMM-Backdrop/scenes");
const W = 1080, H = 1920;
const rng = (seed) => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const f = (n) => Math.round(n * 10) / 10;

const svg = (defs, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMax slice">\n<defs>${defs}</defs>\n${body}\n</svg>\n`;
const lin = (id, stops, x2 = 0, y2 = 1) => `<linearGradient id="${id}" ${x2 ? `x1="0" y1="0" x2="1" y2="0"` : `gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${H}"`}>${stops.map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="${c}"${a < 1 ? ` stop-opacity="${a}"` : ""}/>`).join("")}</linearGradient>`;
const rad = (id, stops) => `<radialGradient id="${id}">${stops.map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join("")}</radialGradient>`;

/** A ridge line: smooth sum of sines + seeded wobble, filled to the bottom. */
function ridge (seed, base, amp, fill, { step = 18, freq = 1, sharp = 0 } = {}) {
	const r = rng(seed); const ph = [r() * 9, r() * 9, r() * 9];
	let d = `M0 ${H}`;
	for (let x = 0; x <= W; x += step) {
		const u = x / W * freq;
		let y = Math.sin(u * 3.1 + ph[0]) * 0.55 + Math.sin(u * 7.3 + ph[1]) * 0.3 + Math.sin(u * 17 + ph[2]) * 0.12;
		if (sharp) y = -Math.abs(y) * 1.6 + 0.4;
		d += `L${x} ${f(base - y * amp + (r() - 0.5) * amp * 0.06)}`;
	}
	return `<path d="${d}L${W} ${H}Z" fill="${fill}"/>`;
}

function stars (seed, n, y0, y1, fill = "#cfd6e0") {
	const r = rng(seed); let s = "";
	for (let i = 0; i < n; i++) {
		const y = y0 + (y1 - y0) * Math.pow(r(), 0.8);
		s += `<circle cx="${f(r() * W)}" cy="${f(y)}" r="${f(0.7 + r() * r() * 1.8)}" opacity="${f(0.15 + r() * 0.5)}"/>`;
	}
	return `<g fill="${fill}">${s}</g>`;
}

function palm (x, base, h, lean, scale, fill) {
	const tx = x + lean, ty = base - h;
	const trunk = `<path d="M${x - 16 * scale} ${base} Q${x + lean * 0.2} ${base - h * 0.55} ${tx - 5 * scale} ${ty} L${tx + 5 * scale} ${ty} Q${x + lean * 0.25 + 10 * scale} ${base - h * 0.5} ${x + 16 * scale} ${base} Z"/>`;
	let fr = "";
	for (const [ang, len, droop] of [[-170, 230, 70], [-140, 250, 90], [-110, 200, 60], [-75, 190, 55], [-40, 250, 90], [-10, 235, 80], [-95, 150, 20], [160, 180, 90], [20, 190, 100]]) {
		const a = ang * Math.PI / 180, L = len * scale;
		const ex = tx + Math.cos(a) * L, ey = ty + Math.sin(a) * L + droop * scale;
		const mx = tx + Math.cos(a) * L * 0.5, my = ty + Math.sin(a) * L * 0.5 - 30 * scale;
		const nx = -Math.sin(a) * 14 * scale, ny = Math.cos(a) * 14 * scale;
		fr += `<path d="M${f(tx)} ${f(ty)} Q${f(mx + nx)} ${f(my + ny)} ${f(ex)} ${f(ey)} Q${f(mx - nx)} ${f(my - ny + 10 * scale)} ${f(tx)} ${f(ty)}Z"/>`;
	}
	return `<g fill="${fill}">${trunk}${fr}</g>`;
}

function pines (seed, base, n, hMin, hMax, fill) {
	const r = rng(seed); let s = "";
	for (let i = 0; i < n; i++) {
		const x = r() * W, h = hMin + r() * (hMax - hMin), w = h * 0.32;
		let d = "";
		for (let k = 0; k < 4; k++) { const t = base - h * k / 4.2, top = base - h * (k + 1.6) / 4.2, ww = w * (1 - k * 0.2); d += `M${f(x - ww / 2)} ${f(t)}L${f(x)} ${f(top)}L${f(x + ww / 2)} ${f(t)}Z`; }
		s += `<path d="${d}"/><rect x="${f(x - 2)}" y="${f(base - 8)}" width="4" height="10"/>`;
	}
	return `<g fill="${fill}">${s}</g>`;
}

const scenes = {}; // name → [[layer, svg body, defs]] back to front
const L = (name, body, defs = "") => [name, body, defs];

// Beach at dusk: low sun on the horizon, calm sea glinting, palms swaying.
{
	const hz = 1390;
	const glints = (seed) => {
		const r = rng(seed); let g = "";
		for (let y = hz + 6; y < 1700; y += 7 + (y - hz) / 18) {
			const t = (y - hz) / 310, w = 30 + t * 220 + r() * 60;
			g += `<rect x="${f(540 - w / 2 + (r() - 0.5) * 60 * t)}" y="${f(y)}" width="${f(w)}" height="${f(1.5 + t * 2)}" rx="1.5" opacity="${f((0.55 - t * 0.4) * (0.5 + r() * 0.5))}"/>`;
		}
		return `<g fill="#8a5a46">${g}</g>`;
	};
	scenes.beach = [
		L("sky", `<rect width="${W}" height="${hz}" fill="url(#sky)"/>
<ellipse cx="540" cy="${hz}" rx="520" ry="260" fill="url(#glow)"/>
<circle cx="540" cy="${hz}" r="62" fill="#a06a4c"/>
<rect y="${hz}" width="${W}" height="${H - hz}" fill="url(#sea)"/>`,
		lin("sky", [[0, "#000"], [0.45, "#000"], [0.6, "#0c0a19"], [0.68, "#251832"], [0.705, "#4b2c3c"], [hz / H, "#6e4040"]]) +
		lin("sea", [[hz / H, "#2a1f2e"], [0.8, "#121019"], [1, "#000"]]) + rad("glow", [[0, "#9a6248", 0.55], [1, "#9a6248", 0]])),
		L("glints-a", glints(7)), L("glints-b", glints(8)),
		L("sand", `<path d="M0 1735 Q300 1700 620 1745 T1080 1720 V1920 H0Z" fill="#070606"/>`),
		L("palms", `${palm(150, 1930, 560, 70, 1, "#030303")}${palm(60, 1940, 420, 120, 0.8, "#030303")}${palm(960, 1930, 470, -80, 0.85, "#030303")}`)
	];
}

// Mountains at night: moon, twinkling stars, mist drifting between the ridges.
{
	const mist = `<linearGradient id="mist" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a4858" stop-opacity="0"/><stop offset=".6" stop-color="#3a4858" stop-opacity=".3"/><stop offset="1" stop-color="#3a4858" stop-opacity="0"/></linearGradient>`;
	const band = (y, h, o) => `<rect x="-120" y="${y}" width="${W + 240}" height="${h}" fill="url(#mist)" opacity="${o}"/>`;
	scenes.mountains = [
		L("sky", `<rect width="${W}" height="${H}" fill="url(#sky)"/>
<circle cx="790" cy="900" r="160" fill="url(#moon)"/><circle cx="790" cy="900" r="34" fill="#8c96a2"/>`,
		lin("sky", [[0, "#000"], [0.38, "#000"], [0.55, "#070b11"], [0.68, "#111923"]]) + rad("moon", [[0, "#aab4c0", 0.35], [1, "#aab4c0", 0]])),
		L("stars-a", stars(3, 90, 620, 1250)), L("stars-b", stars(4, 80, 620, 1250)),
		L("far", ridge(11, 1290, 190, "#253242", { sharp: 1, freq: 1.2 })),
		L("mist-a", band(1200, 260, 1), mist),
		L("mid", ridge(12, 1420, 170, "#18212c", { sharp: 1, freq: 1.6 })),
		L("mist-b", band(1380, 220, 0.7), mist),
		L("near", ridge(13, 1580, 120, "#0d1218", { freq: 1.4 }) + ridge(14, 1740, 80, "#050709", { freq: 2 }))
	];
}

// City skyline at night: windows lighting up and going dark, reflections rippling in the water.
{
	const base = 1640, r = rng(21);
	const blds = [[], []], wins = [[], [], []]; // back/front buildings; windows: steady, set a, set b
	for (const [i, hMin, hMax, rate] of [[0, 140, 460, 0.04], [1, 80, 640, 0.13]]) {
		for (let x = -20; x < W; ) {
			const bw = 50 + r() * 90, bh = hMin + Math.pow(r(), 1.6) * (hMax - hMin), top = base - bh;
			blds[i].push(`<rect x="${f(x)}" y="${f(top)}" width="${f(bw)}" height="${f(bh + 2)}"/>`);
			if (r() < 0.25) blds[i].push(`<rect x="${f(x + bw / 2 - 2)}" y="${f(top - 40 - r() * 50)}" width="3" height="90"/>`);
			for (let wy = top + 14; wy < base - 16; wy += 22) for (let wx = x + 9; wx < x + bw - 14; wx += 15) {
				if (r() < rate) wins[r() < 0.8 ? 0 : r() < 0.5 ? 1 : 2].push(`<rect x="${f(wx)}" y="${f(wy)}" width="6" height="10" opacity="${f(0.2 + r() * 0.45)}"/>`);
			}
			x += bw + (r() < 0.3 ? r() * 18 : 0);
		}
	}
	const city = (w) => `<g fill="#14101d">${blds[0].join("")}</g><g fill="#060509">${blds[1].join("")}</g><g fill="#c9a46a">${w.join("")}</g>`;
	const mirror = (body) => `<g transform="translate(0 ${2 * base}) scale(1 -1)" opacity=".3">${body}</g>`;
	scenes.city = [
		L("sky", `<rect width="${W}" height="${base}" fill="url(#sky)"/>`, lin("sky", [[0, "#000"], [0.45, "#000"], [0.66, "#100c20"], [0.8, "#2a1c3c"], [base / H, "#3b2640"]])),
		L("stars-a", stars(5, 50, 650, 1150)),
		L("reflection", mirror(city(wins[0])) + `<rect y="${base}" width="${W}" height="${H - base}" fill="url(#fade)"/>`, lin("fade", [[base / H, "#000", 0.55], [0.95, "#000", 1]])),
		L("buildings", city(wins[0])),
		L("lights-a", `<g fill="#c9a46a">${wins[1].join("")}</g>`), L("lights-b", `<g fill="#c9a46a">${wins[2].join("")}</g>`)
	];
}

// Northern lights over a still lake with pines: the curtains drift and breathe.
{
	const hz = 1520;
	const blur = `<filter id="blur" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="40"/></filter>`;
	const curtain = (d, c) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="150" stroke-linecap="round" filter="url(#blur)"/>`;
	const c1 = curtain("M-80 1000 C200 820 380 1130 620 900 S980 760 1180 880", "url(#aur)");
	const c2 = curtain("M-50 1200 C240 1050 500 1250 760 1060 S1050 1000 1160 1080", "url(#aur2)");
	const g1 = lin("aur", [[0, "#3c8a6c", 0], [0.5, "#3c8a6c"], [1, "#4a5e8a", 0.6]], 1, 0) + blur;
	const g2 = lin("aur2", [[0, "#2f6e5c"], [0.6, "#56856a"], [1, "#3c8a6c", 0]], 1, 0) + blur;
	const both = (c) => `<g opacity=".5">${c}</g><g transform="translate(0 ${2 * hz}) scale(1 -1)" opacity=".15">${c}</g>`; // curtain + its reflection
	scenes.aurora = [
		L("sky", `<rect width="${W}" height="${hz}" fill="url(#sky)"/><rect y="${hz}" width="${W}" height="${H - hz}" fill="url(#lake)"/>`,
			lin("sky", [[0, "#000"], [0.4, "#000"], [0.62, "#05100e"], [hz / H, "#0e1d1d"]]) + lin("lake", [[hz / H, "#0d1a1a"], [1, "#000"]])),
		L("stars-a", stars(9, 70, 600, 1400, "#d6e2dc")), L("stars-b", stars(10, 70, 600, 1400, "#d6e2dc")),
		L("lights-a", both(c1), g1), L("lights-b", both(c2), g2),
		L("shore", `${pines(31, hz + 4, 26, 60, 150, "#030505")}<path d="M0 1800 Q400 1760 700 1810 T1080 1790 V1920 H0Z" fill="#020303"/>${pines(32, 1830, 5, 250, 420, "#010202")}`)
	];
}

// Desert dunes at dusk under a thin moon: twinkling stars and the odd shooting star.
{
	const dune = (y0, y1, c1, fill) => `<path d="M0 ${y0} C300 ${y0 - 90} ${c1} ${y1 + 60} 1080 ${y1} V1920 H0Z" fill="${fill}"/>`;
	scenes.desert = [
		L("sky", `<rect width="${W}" height="${H}" fill="url(#sky)"/>
<path d="M300 830 a46 46 0 1 0 40 62 a38 38 0 1 1 -40 -62Z" fill="#8a7c6c" opacity=".7"/>`,
			lin("sky", [[0, "#000"], [0.42, "#000"], [0.6, "#140d18"], [0.69, "#3a2330"], [0.73, "#5c3b33"]])),
		L("stars-a", stars(17, 50, 600, 1150, "#e2d6cc")), L("stars-b", stars(18, 45, 600, 1150, "#e2d6cc")),
		L("meteor", `<path d="M640 700 L860 620" stroke="url(#trail)" stroke-width="2.5" stroke-linecap="round"/>`,
			`<linearGradient id="trail" gradientUnits="userSpaceOnUse" x1="640" y1="700" x2="860" y2="620"><stop offset="0" stop-color="#e2d6cc" stop-opacity=".8"/><stop offset="1" stop-color="#e2d6cc" stop-opacity="0"/></linearGradient>`),
		L("dunes", `${dune(1420, 1380, 620, "#2e1f1e")}${dune(1560, 1470, 520, "#1c1312")}
<path d="M760 1520 v-150 q0 -18 16 -18 q16 0 16 18 v150Z M760 1450 h-34 v-46 q0 -12 10 -12 q10 0 10 12 v30 h14Z M792 1430 h30 v-40 q0 -12 10 -12 q10 0 10 12 v56 h-50Z" fill="#0c0807"/>
${dune(1700, 1640, 440, "#0b0807")}`)
	];
}

fs.rmSync(out, { recursive: true, force: true });
for (const [k, layers] of Object.entries(scenes)) {
	fs.mkdirSync(`${out}/${k}`, { recursive: true });
	for (const [name, body, defs] of layers) fs.writeFileSync(`${out}/${k}/${name}.svg`, svg(defs, body));
	console.log(k, layers.map((l) => l[0]).join(" "));
}
