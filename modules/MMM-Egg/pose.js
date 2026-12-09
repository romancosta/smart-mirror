/* MMM-Egg: the character's timeline and drawing. Pure math, shared by the browser (getScripts) and the tests.
 * Character "H": plain round head, bean body, stick limbs with mitten hands; the gesture hand is fist #5
 * (knuckles, thumb, tapered raised finger). Figure units: 100 tall, feet at (0, 0), y up is negative (SVG).
 * Limb angles are degrees from straight down, positive toward +x (walking direction in side view, the viewer's
 * right in front view). skeleton() returns an ordered list of SVG primitives (back to front) for the renderer. */
(function (root) {
	"use strict";

	const DIM = { headR: 10.5, headY: -88, bodyTop: -75, bodyH: 33, bodyW: 14, shoulderY: -71, hipY: -45, upperArm: 17, foreArm: 16, sideW: 11, thigh: 23, shin: 22, legW: 3.6, armW: 3, mittenR: 2.8 };
	const rad = (d) => d * Math.PI / 180;
	const r2 = (n) => +n.toFixed(2);
	const ease = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
	const lerp = (a, b, u) => a + (b - a) * u;
	const lerpPt = (a, b, u) => [lerp(a[0], b[0], u), lerp(a[1], b[1], u)];
	const limb = (x, y, a1, l1, a2, l2) => {
		const x1 = x + l1 * Math.sin(rad(a1)); const y1 = y + l1 * Math.cos(rad(a1));
		return [[r2(x), r2(y)], [r2(x1), r2(y1)], [r2(x1 + l2 * Math.sin(rad(a2))), r2(y1 + l2 * Math.cos(rad(a2)))]];
	};
	/** Rotate (x, y) by `deg` (SVG sense: positive = clockwise) around (cx, cy). */
	const rot = ([x, y], deg, cx, cy) => {
		const c = Math.cos(rad(deg)); const s = Math.sin(rad(deg));
		return [r2(cx + (x - cx) * c - (y - cy) * s), r2(cy + (x - cx) * s + (y - cy) * c)];
	};

	// ---- primitives: {id, tag, a: attributes}; every id always carries the same attribute keys
	const WHITE = "#fff"; const BLACK = "#000";
	const pts = (a) => a.map((p) => `${r2(p[0])},${r2(p[1])}`).join(" ");
	const line = (id, p, w) => ({ id, tag: "polyline", a: { points: pts(p), fill: "none", stroke: WHITE, "stroke-width": w } });
	const circle = (id, x, y, r) => ({ id, tag: "circle", a: { cx: r2(x), cy: r2(y), r: r2(r), fill: WHITE } });
	const ellipse = (id, x, y, rx, ry) => ({ id, tag: "ellipse", a: { cx: r2(x), cy: r2(y), rx: r2(rx), ry: r2(ry), fill: WHITE } });
	const rect = (id, x, y, w, h, rx, transform = "") => ({ id, tag: "rect", a: { x: r2(x), y: r2(y), width: r2(w), height: r2(h), rx: r2(rx), fill: WHITE, transform } });
	const path = (id, d) => ({ id, tag: "path", a: { d, fill: WHITE } });
	/** A black copy behind a shape, a little bigger: separates something in front from the white body behind it. */
	const halo = (p, w) => ({ id: `halo-${p.id}`, tag: p.tag, a: { ...p.a, fill: p.a.fill === "none" ? "none" : BLACK, stroke: BLACK, "stroke-width": (Number(p.a["stroke-width"]) || 0) + w } });

	/**
	 * Fist #5 as one smooth shape (back of the hand to the viewer): folded index / ring / pinky knuckles, thumb bulge
	 * on the inner side, tapered raised finger rising 9 above the knuckles. Wrist at (x, y), scale s.
	 */
	function fist (x, y, s) {
		const P = (dx, dy) => `${r2(x + dx * s)} ${r2(y + dy * s)}`;
		const top = -19;
		return [path("fist", [
			`M ${P(-6, -2.6)}`,
			`Q ${P(-7.4, -5)} ${P(-6, -8.2)}`, // thumb
			`Q ${P(-6, -11.2)} ${P(-3.7, -11.1)} Q ${P(-2.4, -11)} ${P(-2.3, -9.6)}`, // index knuckle
			`L ${P(-1.9, top + 1.9)} Q ${P(-1.9, top)} ${P(0, top)} Q ${P(1.9, top)} ${P(1.9, top + 1.9)} L ${P(2.3, -9.6)}`, // raised finger
			`Q ${P(2.4, -10.9)} ${P(3.5, -10.9)} Q ${P(4.4, -10.9)} ${P(4.6, -10.2)}`, // ring
			`Q ${P(5, -10.6)} ${P(5.6, -10.3)} Q ${P(6.1, -10)} ${P(6, -8.8)}`, // pinky
			`L ${P(6, -2.6)} Q ${P(6, 0.5)} ${P(3, 0.5)} L ${P(-3, 0.5)} Q ${P(-6, 0.5)} ${P(-6, -2.6)} Z`
		].join(" "))];
	}

	/** Tapered segment a→b (widths wa→wb) as a filled outline: the forearm coming toward the viewer. */
	function taper (id, a, b, wa, wb) {
		const dx = b[0] - a[0]; const dy = b[1] - a[1]; const L = Math.hypot(dx, dy) || 1; const nx = -dy / L; const ny = dx / L;
		const q = [[a[0] + nx * wa / 2, a[1] + ny * wa / 2], [b[0] + nx * wb / 2, b[1] + ny * wb / 2], [b[0] - nx * wb / 2, b[1] - ny * wb / 2], [a[0] - nx * wa / 2, a[1] - ny * wa / 2]];
		const ra = r2(wa / 2); // rounded elbow end; the wrist end is under the fist
		const d = `M ${r2(q[3][0])} ${r2(q[3][1])} A ${ra} ${ra} 0 0 1 ${r2(q[0][0])} ${r2(q[0][1])} L ${q.slice(1).map((p) => `${r2(p[0])} ${r2(p[1])}`).join(" L ")} Z`;
		return path(id, d);
	}

	/**
	 * Where the act is at `t` seconds.
	 * @param {object} c {screenW, figW, speed (px/s), stride (px per step cycle), pause, turn, raise, hold, lower}
	 * @returns {{x, view: "side"|"front", phase, amp, raise, scaleX, done}}
	 */
	function frame (t, c) {
		const center = c.screenW / 2;
		const startX = -c.figW; const endX = c.screenW + c.figW;
		const walkIn = (center - startX) / c.speed; const walkOut = (endX - center) / c.speed;
		const ramp = Math.min(0.5, walkIn / 4); // the stroll eases to a stop / back into motion
		const steps = [["in", walkIn], ["pause", c.pause], ["turn1", c.turn], ["raise", c.raise], ["hold", c.hold], ["lower", c.lower], ["turn2", c.turn], ["out", walkOut]];
		let t0 = 0;
		for (const [name, d] of steps) {
			if (t < t0 + d) return at(name, t - t0, d);
			t0 += d;
		}
		return { x: endX, view: "side", phase: 0, amp: 0, raise: 0, scaleX: 1, done: true };

		function at (name, u, d) {
			const base = { x: center, view: "side", phase: 0, amp: 0, raise: 0, scaleX: 1, done: false };
			const cycle = (dist) => (dist / c.stride) * 2 * Math.PI;
			switch (name) {
				case "in": {
					const x = startX + u * c.speed;
					return { ...base, x, phase: cycle(x - startX), amp: Math.min(1, (d - u) / ramp) };
				}
				case "turn1": case "turn2": {
					const f = u / d; const toFront = name === "turn1";
					return { ...base, view: (f < 0.5) === toFront ? "side" : "front", scaleX: Math.max(0.05, Math.abs(Math.cos(Math.PI * f))) };
				}
				case "raise": return { ...base, view: "front", raise: ease(u / d) };
				case "hold": return { ...base, view: "front", raise: 1 };
				case "lower": return { ...base, view: "front", raise: 1 - ease(u / d) };
				case "out": {
					const x = center + u * c.speed;
					return { ...base, x, phase: cycle(x - center), amp: Math.min(1, u / ramp) };
				}
				default: return base; // pause
			}
		}
	}

	/** Total running time in seconds. */
	function duration (c) {
		return (c.screenW / 2 + c.figW) / c.speed + c.pause + 2 * c.turn + c.raise + c.hold + c.lower + (c.screenW / 2 + c.figW) / c.speed;
	}

	/** Side view, walking right: a slow, loose stroll — leaning back a little, arms hanging and swinging late. */
	function side (f) {
		const D = DIM; const a = f.amp; const p = f.phase;
		const s = Math.sin(p) * a;
		const bob = -2.2 * a * Math.abs(Math.cos(p)); // lazy bounce, twice per stride
		const lean = -4 * a; // lean back (top toward -x)
		const hip = [0, D.hipY + bob];
		const up = (pt) => rot([pt[0], pt[1] + bob], lean, 0, hip[1]);
		const knee = (ph) => 30 * a * Math.max(0, Math.cos(ph));
		const legNear = limb(hip[0], hip[1], 22 * s, D.thigh, 22 * s - knee(p), D.shin);
		const legFar = limb(hip[0], hip[1], -22 * s, D.thigh, -22 * s - knee(p + Math.PI), D.shin);
		const sh = up([-1, D.shoulderY]);
		// Arms: small swing opposite the legs, hanging slightly behind, forearm lagging (floppy, not marching).
		const arm = (sign, lag) => {
			const upper = -6 * a - 19 * sign * s;
			const fore = upper + 9 * a + 15 * a * Math.sin(p * sign - lag);
			return limb(sh[0], sh[1], upper, D.upperArm, fore, D.foreArm);
		};
		const armNear = arm(1, 0.9); const armFar = arm(-1, 0.9 + Math.PI);
		const head = up([0, D.headY]);
		return {
			zoom: 1,
			prims: [
				line("legFar", legFar, D.legW), line("armFar", armFar, D.armW), circle("handFar", ...armFar[2], D.mittenR),
				rect("body", -D.sideW / 2, D.bodyTop + bob, D.sideW, D.bodyH, D.sideW / 2, `rotate(${r2(lean)} 0 ${r2(hip[1])})`),
				circle("head", head[0], head[1], D.headR),
				line("legNear", legNear, D.legW), line("armNear", armNear, D.armW), circle("handNear", ...armNear[2], D.mittenR)
			]
		};
	}

	/**
	 * Front view. raise 0 → arms hanging; 1 → the viewer-right arm thrust at the viewer: the arm is seen end-on
	 * (short, widening toward us), the fist is big and in front of the body (black edge where it overlaps),
	 * and the whole figure leans in a touch (zoom).
	 */
	function front (f) {
		const D = DIM; const e = f.raise;
		const legL = limb(-3, D.hipY, -7, D.thigh, -5, D.shin);
		const legR = limb(3, D.hipY, 7, D.thigh, 5, D.shin);
		const shL = [-D.bodyW / 2 + 0.5, D.shoulderY]; const shR = [D.bodyW / 2 - 0.5, D.shoulderY];
		const armL = limb(shL[0], shL[1], -9, D.upperArm, -4, D.foreArm);
		const hang = limb(shR[0], shR[1], 9, D.upperArm, 4, D.foreArm);
		const prims = [
			line("legL", legL, D.legW), line("legR", legR, D.legW),
			rect("body", -D.bodyW / 2, D.bodyTop, D.bodyW, D.bodyH, D.bodyW / 2, ""),
			circle("head", 0, D.headY, D.headR),
			line("armL", armL, D.armW), circle("handL", ...armL[2], D.mittenR)
		];
		if (e <= 0.02) {
			prims.push(line("armR", hang, D.armW), circle("handR", ...hang[2], D.mittenR));
			return { zoom: 1, prims };
		}
		// Extended: the arm points straight at the viewer, so it shows only as a short cone from the shoulder that
		// widens toward us and disappears behind the fist; the fist (closer = bigger) ends up wider than the head,
		// in front of the chest with the finger in front of the chin. Thin black edges keep each layer separate.
		const wrist = lerpPt(hang[2], [2.5, -42], e);
		const s = lerp(0.6, 1.9, e);
		const arm = taper("armToward", shR, wrist, D.armW, lerp(D.armW, 10, e));
		const hand = fist(wrist[0], wrist[1], s);
		const o = Math.min(1, e / 0.35);
		const edge = 1.1;
		prims.push(halo(arm, edge), arm, ...hand.map((h) => halo(h, edge)));
		for (const h of hand) { h.a.opacity = r2(o); prims.push(h); }
		prims[prims.length - 1 - hand.length].a.opacity = r2(o);
		return { zoom: r2(1 + 0.05 * e), prims };
	}

	/** Everything to draw for one frame: {zoom, prims: [{id, tag, a}] back to front}. */
	function skeleton (f) {
		return f.view === "side" ? side(f) : front(f);
	}

	// ------------------------------------------------------------------ cartwheel (same character, face-on, rolling right)
	const CW = { cx: 0, cy: -54, armAngle: 40, legAngle: 38 }; // rotation centre (mid-torso); arms up in a V, legs apart in a V

	/** The star pose before rotating: shoulder/hip/hand/foot points in figure units. */
	function star () {
		const D = DIM;
		const S = [0, D.shoulderY]; const H = [0, D.hipY];
		const along = (o, deg, len, down) => [r2(o[0] + len * Math.sin(rad(deg))), r2(o[1] + (down ? 1 : -1) * len * Math.cos(rad(deg)))];
		const armLen = D.upperArm + D.foreArm; const legLen = D.thigh + D.shin;
		return {
			S, H,
			handL: along(S, -CW.armAngle, armLen, false), handR: along(S, CW.armAngle, armLen, false),
			footL: along(H, -CW.legAngle, legLen, true), footR: along(H, CW.legAngle, legLen, true)
		};
	}

	/** Average distance from the centre to the hands and feet: how far one radian of roll carries him (no slipping). */
	function rollRadius () {
		const g = star();
		const d = (p) => Math.hypot(p[0] - CW.cx, p[1] - CW.cy);
		return (d(g.handL) + d(g.handR) + d(g.footL) + d(g.footR)) / 4;
	}

	/**
	 * Where the cartwheel is at `t` seconds: rolls in from off-screen left to off-screen right at constant speed.
	 * @param {object} c {screenW, figW (margin off-screen), speed (px/s), unit (px per figure unit)}
	 * @returns {{x, theta (radians, clockwise), done}}
	 */
	function cartFrame (t, c) {
		const startX = -c.figW; const endX = c.screenW + c.figW;
		const x = startX + t * c.speed;
		if (x >= endX) return { x: endX, theta: (endX - startX) / (rollRadius() * c.unit), done: true };
		return { x, theta: (x - startX) / (rollRadius() * c.unit), done: false };
	}

	const cartDuration = (c) => (c.screenW + 2 * c.figW) / c.speed;

	/** One frame of the roll: every point rotated about the centre, then lowered so the lowest part just touches the ground (y = 0). */
	function cartSkeleton (f) {
		const D = DIM; const g = star();
		const deg = f.theta * 180 / Math.PI;
		const R = ([x, y]) => rot([x, y], deg, CW.cx, CW.cy);
		const handL = R(g.handL); const handR = R(g.handR); const footL = R(g.footL); const footR = R(g.footR);
		const S = R(g.S); const H = R(g.H); const head = R([0, D.headY]);
		const low = Math.max(handL[1] + D.mittenR, handR[1] + D.mittenR, footL[1] + D.legW / 2, footR[1] + D.legW / 2, head[1] + D.headR);
		const dy = -low; // lift/lower so the lowest point rests on the ground
		const Y = (p) => [p[0], r2(p[1] + dy)];
		return {
			zoom: 1,
			prims: [
				line("cw-legL", [Y(H), Y(footL)], D.legW), line("cw-legR", [Y(H), Y(footR)], D.legW),
				line("cw-armL", [Y(S), Y(handL)], D.armW), line("cw-armR", [Y(S), Y(handR)], D.armW),
				rect("cw-body", -D.bodyW / 2, D.bodyTop + dy, D.bodyW, D.bodyH, D.bodyW / 2, `rotate(${r2(deg)} ${CW.cx} ${r2(CW.cy + dy)})`),
				circle("cw-head", head[0], head[1] + dy, D.headR),
				circle("cw-handL", handL[0], handL[1] + dy, D.mittenR), circle("cw-handR", handR[0], handR[1] + dy, D.mittenR)
			]
		};
	}

	const api = { DIM, frame, duration, skeleton, fist, ease, cartFrame, cartDuration, cartSkeleton, rollRadius, g: { limb, rot, line, circle, ellipse, rect, path, halo, fist, taper, lerpPt } };
	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.EggPose = api;
})(this);
