/* MMM-Egg: the stick figure's timeline and skeleton. Pure math, shared by the browser (getScripts) and the tests.
 * Figure units: 100 tall, feet at (0, 0), y up is negative (SVG). Angles are degrees from straight down,
 * positive toward +x (the walking direction in side view, the viewer's right in front view). */
(function (root) {
	"use strict";

	const DIM = { headR: 9, headY: -89, neckY: -80, shoulderY: -74, hipY: -45, upperArm: 18, foreArm: 17, thigh: 23, shin: 22 };
	const rad = (d) => d * Math.PI / 180;
	const limb = (x, y, a1, l1, a2, l2) => {
		const x1 = x + l1 * Math.sin(rad(a1)); const y1 = y + l1 * Math.cos(rad(a1));
		return [[x, y], [+x1.toFixed(2), +y1.toFixed(2)], [+(x1 + l2 * Math.sin(rad(a2))).toFixed(2), +(y1 + l2 * Math.cos(rad(a2))).toFixed(2)]];
	};
	const ease = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
	const lerp = (a, b, u) => a + (b - a) * u;

	/**
	 * Where the act is at `t` seconds.
	 * @param {number} t
	 * @param {object} c {screenW, figW, speed (px/s), stride (px per step cycle), pause, turn, raise, hold, lower}
	 * @returns {{x, view: "side"|"front", phase, amp, raise, scaleX, done}}
	 */
	function frame (t, c) {
		const center = c.screenW / 2;
		const startX = -c.figW; const endX = c.screenW + c.figW;
		const walkIn = (center - startX) / c.speed; const walkOut = (endX - center) / c.speed;
		const ramp = Math.min(0.35, walkIn / 4); // legs ease to a stop / start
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

	/** Total running time in seconds (for the news hide/show and a safety timeout). */
	function duration (c) {
		const center = c.screenW / 2;
		return (center + c.figW) / c.speed + c.pause + 2 * c.turn + c.raise + c.hold + c.lower + (c.screenW / 2 + c.figW) / c.speed;
	}

	/** Outline of a fist (knuckle bumps, thumb folded across) with the middle finger `fingerUp` units tall, wrist at (x, y). */
	function handPath (x, y, fingerUp) {
		const P = (dx, dy) => `${+(x + dx).toFixed(2)} ${+(y + dy).toFixed(2)}`;
		const top = -fingerUp;
		return `M ${P(-7, 0)} L ${P(-7, -9)} Q ${P(-7, -12)} ${P(-4.5, -12)} Q ${P(-2, -12)} ${P(-2, -10)} ` +
			`L ${P(-2, top + 2)} Q ${P(-2, top)} ${P(0, top)} Q ${P(2, top)} ${P(2, top + 2)} ` +
			`L ${P(2, -10)} Q ${P(2, -12)} ${P(4.5, -12)} Q ${P(7, -12)} ${P(7, -9)} L ${P(7, 0)} Z ` +
			`M ${P(-7, -5)} L ${P(1, -5)}`;
	}

	/**
	 * Joint positions for one frame.
	 * @returns {{head: [x, y, r], torso: [[x, y], [x, y]], armL, armR, legL, legR: [[x,y],[x,y],[x,y]], hand: null|{d: svg path, o: opacity}}}
	 */
	function skeleton (f) {
		const D = DIM;
		const bob = f.view === "side" ? -1.5 * f.amp * Math.abs(Math.cos(f.phase)) : 0;
		const hipY = D.hipY + bob; const sh = D.shoulderY + bob;
		const out = { head: [0, D.headY + bob, D.headR], torso: [[0, D.neckY + bob], [0, hipY]], hand: null };
		if (f.view === "side") {
			const s = Math.sin(f.phase) * f.amp;
			const thighA = 26 * s; const thighB = -26 * s;
			const knee = (p) => 32 * f.amp * Math.max(0, Math.cos(p)); // the forward-swinging leg bends at the knee
			out.legL = limb(0, hipY, thighA, D.thigh, thighA - knee(f.phase), D.shin);
			out.legR = limb(0, hipY, thighB, D.thigh, thighB - knee(f.phase + Math.PI), D.shin);
			out.armL = limb(0, sh, -22 * s, D.upperArm, -22 * s + 18 * f.amp + 4, D.foreArm);
			out.armR = limb(0, sh, 22 * s, D.upperArm, 22 * s + 18 * f.amp + 4, D.foreArm);
			return out;
		}
		// Front view: feet apart, the viewer-left arm down, the viewer-right arm comes up with the gesture.
		out.legL = limb(0, hipY, -10, D.thigh, -8, D.shin);
		out.legR = limb(0, hipY, 10, D.thigh, 8, D.shin);
		out.armL = limb(0, sh, -14, D.upperArm, -8, D.foreArm);
		const r = f.raise;
		out.armR = limb(0, sh, lerp(14, 115, r), D.upperArm, lerp(8, 180, r), D.foreArm);
		if (r > 0.55) { // back of the fist toward the viewer, middle finger rising out of it, on the raised forearm
			const [wx, wy] = out.armR[2];
			const o = Math.min(1, (r - 0.55) / 0.3);
			out.hand = { d: handPath(wx, wy, 10 + 13 * o), o };
		}
		return out;
	}

	const api = { DIM, frame, duration, skeleton, handPath, ease };
	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.EggPose = api;
})(this);
