/* MMM-Egg: every act the stick character can play, as one interface the renderer drives frame by frame.
 * Pure math (no DOM), shared by the browser (getScripts, after pose.js) and the tests.
 *
 *   make(kind, c) → { duration, render(t) → { done, x, y, sx, zoom, rot, pivot, prims } }
 *     c: { screenW, screenH, H (figure height px), u (px per figure unit), groundY (screen y of the ground line),
 *          plus the opinion's / cartwheel's own settings }
 *     x, y: px. x = the figure's centre line on screen, y = extra vertical shift (negative = up).
 *     sx: horizontal flip / squash (turns, facing left). rot (deg, clockwise) about (0, pivot) in figure units.
 *     prims: SVG primitives back to front (pose.js format; each id always carries the same attribute keys).
 *
 * Figure units as in pose.js: 100 tall, feet at (0, 0), y down. Side views face +x (sx -1 faces left).
 * Limb angles: degrees from straight down, positive toward +x. A limb can also be given as {to: [x, y]}: the
 * joint is then placed by two-bone IK (knees bend forward, elbows back unless `bend` says otherwise). */
(function (root) {
	"use strict";

	const P = typeof module !== "undefined" && module.exports ? require("./pose.js") : root.EggPose;
	const D = P.DIM;
	const { limb, rot, line, circle, rect, halo, fist, taper } = P.g;
	const ease = P.ease;
	const rad = (d) => d * Math.PI / 180;
	const r2 = (n) => +n.toFixed(2);
	const lerp = (a, b, u) => a + (b - a) * u;
	const lerpPt = (a, b, u) => [lerp(a[0], b[0], u), lerp(a[1], b[1], u)];
	const clamp01 = (u) => (u < 0 ? 0 : u > 1 ? 1 : u);
	const easeOut = (u) => 1 - (1 - clamp01(u)) ** 2;
	const easeIn = (u) => clamp01(u) ** 2;
	const TAU = 2 * Math.PI;
	const WHITE = "#fff";
	const TORSO = D.hipY - D.shoulderY; // hip → shoulders (26)
	const NECK = D.hipY - D.headY; // hip → head centre (43)
	const STRIDE = 108; // figure units travelled per running cycle (feet don't skate)

	const pts = (a) => a.map((p) => `${r2(p[0])},${r2(p[1])}`).join(" ");
	const stroke = (id, p, w, opacity = 1) => ({ id, tag: "polyline", a: { points: pts(p), fill: "none", stroke: WHITE, "stroke-width": w, opacity: r2(opacity) } });
	const ring = (id, x, y, r, w) => ({ id, tag: "circle", a: { cx: r2(x), cy: r2(y), r: r2(r), fill: "none", stroke: WHITE, "stroke-width": w } });
	const strokePath = (id, d, w, opacity = 1) => ({ id, tag: "path", a: { d, fill: "none", stroke: WHITE, "stroke-width": w, opacity: r2(opacity) } });
	const fillPath = (id, d, opacity = 1) => ({ id, tag: "path", a: { d, fill: WHITE, opacity: r2(opacity) } });
	const dot = (id, x, y, r, opacity = 1) => ({ id, tag: "circle", a: { cx: r2(x), cy: r2(y), r: r2(r), fill: WHITE, opacity: r2(opacity) } });
	const add = (p, d) => [p[0] + d[0], p[1] + d[1]];

	// ---- looseness helpers (pure: everything is a function of time)
	/** Loose arm angles [upper, fore] (deg from straight down), after the stroll arm in pose.js side(): hangs a little behind, small swing, forearm trailing by `lag` rad, elbow only slightly bent. */
	function looseAng (ph, { hang = -6, swing = 19, lag = 0.9, bend = 9, flex = 15, amp = 1 } = {}) {
		const upper = amp * (hang + swing * Math.sin(ph));
		return [upper, upper + amp * bend + amp * flex * Math.sin(ph - lag)];
	}
	/** The same arm as limb points from shoulder S [x, y]. */
	const looseArm = (S, ph, o) => { const a = looseAng(ph, o); return limb(S[0], S[1], a[0], D.upperArm, a[1], D.foreArm); };
	/** Follow-through: a damped sine dt seconds after an event (0 before it). */
	const settle = (dt, amp, freq = 2.2, decay = 6) => (dt < 0 ? 0 : amp * Math.exp(-decay * dt) * Math.sin(TAU * freq * dt));
	/** Slow, slightly irregular sway in -1…1 (~0.6–0.75 Hz); scale it by the allowed degrees. */
	const idle = (t, seed = 0) => 0.7 * Math.sin(TAU * 0.6 * t + seed) + 0.3 * Math.sin(TAU * 0.75 * t + seed * 2.3 + 1);
	/** One smooth 0→1→0 bump over `len` seconds starting at `dt` = 0. */
	const pulse = (dt, len) => (dt <= 0 || dt >= len ? 0 : Math.sin(Math.PI * dt / len));

	/** Two-bone IK: joint between A and the target B (unreachable → straight toward B). bend +1 puts the joint on the +x side of a limb hanging down. */
	function ik (A, B, l1, l2, bend) {
		const dx = B[0] - A[0]; const dy = B[1] - A[1]; const d = Math.hypot(dx, dy) || 1e-6;
		const ux = dx / d; const uy = dy / d;
		const dd = Math.min(d, l1 + l2 - 0.01);
		const a = -bend * Math.acos(Math.max(-1, Math.min(1, (l1 * l1 + dd * dd - l2 * l2) / (2 * l1 * dd))));
		const J = [A[0] + l1 * (ux * Math.cos(a) - uy * Math.sin(a)), A[1] + l1 * (ux * Math.sin(a) + uy * Math.cos(a))];
		const E = [A[0] + ux * dd, A[1] + uy * dd];
		return [[r2(A[0]), r2(A[1])], [r2(J[0]), r2(J[1])], [r2(E[0]), r2(E[1])]];
	}
	const limbAt = (o, spec, l1, l2, bend) => (Array.isArray(spec) ? limb(o[0], o[1], spec[0], l1, spec[1], l2) : ik(o, spec.to, l1, l2, spec.bend ?? bend));
	const shift = (pl, dy) => pl.map((p) => [p[0], r2(p[1] + dy)]);

	/**
	 * Side view, facing +x. p: {hip [x, y], torso (deg, + leans forward), legN, legF, armN, armF (limb specs),
	 * ground (lower/raise so the lower foot touches y = 0), head [dx, dy], twist 0…1 (upper body turned to the
	 * viewer), opinion 0…1 (with twist: the viewer-right arm thrust at the viewer, fist #5)}.
	 */
	function rigSide (p) {
		const hip0 = p.hip || [0, D.hipY];
		let legN = limbAt(hip0, p.legN, D.thigh, D.shin, 1); let legF = limbAt(hip0, p.legF, D.thigh, D.shin, 1);
		const dy = p.ground ? -Math.max(legN[2][1], legF[2][1]) : 0;
		legN = shift(legN, dy); legF = shift(legF, dy);
		const hip = [hip0[0], hip0[1] + dy];
		const t = p.torso || 0; const dir = [Math.sin(rad(t)), -Math.cos(rad(t))];
		const S = [hip[0] + dir[0] * TORSO, hip[1] + dir[1] * TORSO];
		const head = add([hip[0] + dir[0] * NECK, hip[1] + dir[1] * NECK], p.head || [0, 0]);
		const tw = p.twist || 0;
		const bw = lerp(D.sideW, D.bodyW, tw);
		const body = rect("r-body", hip[0] - bw / 2, hip[1] - 30, bw, D.bodyH, bw / 2, `rotate(${r2(t)} ${r2(hip[0])} ${r2(hip[1])})`);
		const feet = (which, leg) => (p.feet ? [line(`r-foot${which}`, [leg[2], [p.feet[which][0], r2(p.feet[which][1] + dy)]], D.legW)] : []);
		if (tw < 0.5) {
			const armN = limbAt(S, p.armN, D.upperArm, D.foreArm, -1); const armF = limbAt(S, p.armF, D.upperArm, D.foreArm, -1);
			return [
				line("r-legF", legF, D.legW), ...feet("F", legF), line("r-armF", armF, D.armW), circle("r-handF", ...armF[2], D.mittenR),
				body, circle("r-head", head[0], head[1], D.headR),
				line("r-legN", legN, D.legW), ...feet("N", legN), line("r-armN", armN, D.armW), circle("r-handN", ...armN[2], D.mittenR)
			];
		}
		// Upper body square to the viewer: arms from both shoulders, the right one may come at you with the fist.
		const sw = p.swing || 0;
		const shL = [S[0] - bw / 2 + 0.5, S[1]]; const shR = [S[0] + bw / 2 - 0.5, S[1]];
		const armL = limb(shL[0], shL[1], -9 + sw, D.upperArm, -4 + sw * 1.4, D.foreArm);
		const hang = limb(shR[0], shR[1], 9 - sw, D.upperArm, 4 - sw * 1.4, D.foreArm);
		const prims = [line("r-legF", legF, D.legW), body, circle("r-head", head[0], head[1], D.headR), line("r-legN", legN, D.legW),
			line("r-armL", armL, D.armW), circle("r-handL", ...armL[2], D.mittenR)];
		const e = p.opinion || 0;
		if (e <= 0.02) return prims.concat([line("r-armR", hang, D.armW), circle("r-handR", ...hang[2], D.mittenR)]);
		const wrist = lerpPt(hang[2], [S[0] + 2.5, S[1] + 29], e);
		const arm = taper("r-armToward", shR, wrist, D.armW, lerp(D.armW, 10, e));
		const hand = fist(wrist[0], wrist[1], lerp(0.6, 1.9, e))[0];
		const o = r2(Math.min(1, e / 0.35));
		const hh = halo(hand, 1.1); hh.id = "r-halo-fist"; hh.a.opacity = o;
		const h = { ...hand, id: "r-fist", a: { ...hand.a, opacity: o } };
		const ha = halo(arm, 1.1); ha.id = "r-halo-arm";
		return prims.concat([ha, arm, hh, h]);
	}

	// Front view (face-on). Rotates about mid-torso, then (ground) rests the lowest part on y = 0.
	const CENTRE = -54;
	const STAND = { armL: [-9, -4], armR: [9, 4], legL: [-7, -5], legR: [7, 5] };
	const STAR = { armL: [-140, -140], armR: [140, 140], legL: [-38, -38], legR: [38, 38] }; // the cartwheel's star
	const SPLAT = { armL: [-75, -40], armR: [100, 150], legL: [-16, -8], legR: [22, 14] }; // in a heap
	const lerpFront = (a, b, u) => Object.fromEntries(Object.keys(a).map((k) => [k, [lerp(a[k][0], b[k][0], u), lerp(a[k][1], b[k][1], u)]]));

	/** p: {armL, armR, legL, legR: [upper, lower] angles; rot (deg clockwise); headDx; dy}. Returns {prims, head}. */
	function rigFront (p) {
		const bw = D.bodyW; const R = (q) => rot(q, p.rot || 0, 0, CENTRE);
		const L = (o, a, l1, l2) => limb(o[0], o[1], a[0], l1, a[1], l2).map(R);
		const armL = L([-bw / 2 + 0.5, D.shoulderY], p.armL, D.upperArm, D.foreArm); const armR = L([bw / 2 - 0.5, D.shoulderY], p.armR, D.upperArm, D.foreArm);
		const legL = L([-3, D.hipY], p.legL, D.thigh, D.shin); const legR = L([3, D.hipY], p.legR, D.thigh, D.shin);
		const head = R([p.headDx || 0, D.headY]);
		const caps = [R([0, D.bodyTop + bw / 2]), R([0, D.bodyTop + D.bodyH - bw / 2])];
		const low = Math.max(...[armL, armR].flatMap((a) => [a[1][1], a[2][1] + D.mittenR]), ...[legL, legR].flatMap((a) => [a[1][1], a[2][1] + D.legW / 2]),
			head[1] + D.headR, ...caps.map((q) => q[1] + bw / 2));
		const dy = -low + (p.dy || 0);
		const Y = (pl) => shift(pl, dy);
		const hL = Y(armL)[2]; const hR = Y(armR)[2];
		return {
			head: [head[0], head[1] + dy],
			prims: [
				line("f-legL", Y(legL), D.legW), line("f-legR", Y(legR), D.legW),
				rect("f-body", -bw / 2, D.bodyTop + dy, bw, D.bodyH, bw / 2, `rotate(${r2(p.rot || 0)} 0 ${r2(CENTRE + dy)})`),
				circle("f-head", head[0], head[1] + dy, D.headR),
				line("f-armL", Y(armL), D.armW), line("f-armR", Y(armR), D.armW),
				circle("f-handL", ...hL, D.mittenR), circle("f-handR", ...hR, D.mittenR)
			]
		};
	}

	// ------------------------------------------------------------------ shared moves
	/** Running, side view. ph = phase (radians, from distance), k = effort 0…1+ (0 = standing). */
	function runPose (ph, k = 1) {
		const leg = (q) => { const th = 6 * k + 40 * k * Math.sin(q); return [th, th - (12 * k + 85 * k * Math.max(0, Math.cos(q)))]; };
		// Loose arms: a modest swing, the forearm trailing the upper arm (flaps rather than pumps), the two sides a bit different.
		const arm = (q, a, lag) => { const up = -4 * k + 28 * k * a * Math.sin(q); return [up, up + 25 + 30 * k + 20 * k * Math.sin(q - lag)]; };
		return { torso: 2 + 10 * k + 1.2 * k * Math.cos(2 * ph), head: [0, 0.7 * k * Math.cos(2 * ph - 0.7)],
			legN: leg(ph), legF: leg(ph + Math.PI), armN: arm(ph + Math.PI, 1, 0.9), armF: arm(ph, 0.8, 1.25), ground: true };
	}
	const STAND_SIDE = { torso: 2, legN: [3, 0], legF: [-3, 0], armN: [-4, 4], armF: [4, 10], ground: true };
	const phaseAt = (distPx, c) => distPx / (STRIDE * c.u) * TAU;

	/** Distance covered after t s, starting from rest, accelerating at acc (px/s²) up to v (px/s). */
	const accelDist = (t, v, acc) => (t < v / acc ? 0.5 * acc * t * t : v * v / (2 * acc) + v * (t - v / acc));
	const accelTime = (dist, v, acc) => (dist < v * v / (2 * acc) ? Math.sqrt(2 * dist / acc) : v / acc + (dist - v * v / (2 * acc)) / v);

	/** Timeline: [[name, seconds], …] → the segment at t with local time and progress. */
	function seq (t, segs) {
		let t0 = 0;
		for (const [name, d] of segs) {
			if (t < t0 + d) return { name, lt: t - t0, u: d > 0 ? (t - t0) / d : 1, d };
			t0 += d;
		}
		return null;
	}
	const total = (segs) => segs.reduce((s, [, d]) => s + d, 0);
	const DONE = { done: true, x: 0, prims: [] };
	/** Turning 0→1: a squash through edge-on; the second half shows the new view. */
	const turnSx = (u) => Math.max(0.05, Math.abs(Math.cos(Math.PI * u)));

	/** Speed lines trailing behind a sprinter (figure units, behind = -x). */
	function speedLines (ph, o = 0.75) {
		return [-72, -55, -38].map((y, i) => {
			const len = 16 + 7 * Math.sin(ph * 1.7 + i * 2.1);
			return stroke(`sp-${i}`, [[-26 - len - i * 3, y], [-24 - i * 3, y]], 1.6, o);
		});
	}

	/** Little dizzy stars circling above the head. */
	function dizzy (head, t, o) {
		return [0, 1, 2].map((i) => {
			const a = TAU * (t * 1.3 + i / 3);
			return dot(`dz-${i}`, head[0] + 14 * Math.cos(a), head[1] - D.headR - 6 + 3.5 * Math.sin(a), 2.4 + 0.6 * Math.sin(a), o);
		});
	}

	// ------------------------------------------------------------------ the acts
	const off = (c) => c.H * 0.6; // px beyond an edge where he's out of sight

	const ACTS = {
		/** The phone egg: stroll in, turn, share an opinion, stroll out (pose.js). */
		opinion (c) {
			const cfg = { screenW: c.screenW, figW: c.H * 0.45, speed: c.speed, stride: c.H * 1.05, pause: c.pause, turn: c.turn, raise: c.raise, hold: c.hold, lower: c.lower };
			return {
				duration: P.duration(cfg),
				render (t) {
					const f = P.frame(t, cfg);
					if (f.done) return DONE;
					const sk = P.skeleton(f);
					return { done: false, x: f.x, sx: f.scaleX, zoom: sk.zoom, prims: sk.prims };
				}
			};
		},

		/** The original random one: a clean cartwheel across (pose.js). */
		cartwheel (c) {
			const cfg = { screenW: c.screenW, figW: c.H * 0.5, speed: c.cartwheelSpeed, unit: c.u };
			return {
				duration: P.cartDuration(cfg),
				render (t) {
					const f = P.cartFrame(t, cfg);
					return f.done ? DONE : { done: false, x: f.x, prims: P.cartSkeleton(f).prims };
				}
			};
		},

		/** Flat-out sprint across without breaking stride, speed lines trailing. */
		sprint (c) {
			const v = 820; const x0 = -off(c); const dur = (c.screenW + 2 * off(c)) / v;
			return {
				duration: dur,
				render (t) {
					if (t >= dur) return DONE;
					const x = x0 + v * t; const ph = phaseAt(x - x0, c);
					return { done: false, x, prims: [...speedLines(ph), ...rigSide(runPose(ph, 1.15))] };
				}
			};
		},

		/** Runs across; on the way, without breaking stride, turns his shoulders to you and shares his opinion of you. */
		runby (c) {
			const v = 450; const x0 = -off(c); const dur = (c.screenW + 2 * off(c)) / v;
			const g0 = (c.screenW * 0.12 - x0) / v; // the gesture starts once he's well on screen
			const G = [["in", 0.16], ["raise", 0.3], ["hold", 0.75], ["lower", 0.3], ["out", 0.16]];
			return {
				duration: dur,
				render (t) {
					if (t >= dur) return DONE;
					const x = x0 + v * t; const ph = phaseAt(x - x0, c);
					const pose = runPose(ph, 0.9);
					const s = seq(t - g0, G);
					if (t >= g0 && s) {
						const tw = s.name === "in" ? ease(s.u) : s.name === "out" ? 1 - ease(s.u) : 1;
						const e = s.name === "raise" ? ease(s.u) : s.name === "hold" ? 1 : s.name === "lower" ? 1 - ease(s.u) : 0;
						Object.assign(pose, { twist: tw, opinion: e, torso: lerp(pose.torso, 4, tw), swing: 14 * Math.sin(ph) });
					}
					return { done: false, x, prims: rigSide(pose) };
				}
			};
		},

		/** Cartwheels in, wipes out mid-wheel, lies there, gets up, shakes his head (stars), runs off. */
		wipeout (c) {
			const Rpx = P.rollRadius() * c.u; const vRoll = c.cartwheelSpeed || 460;
			const fallAt = c.screenW * 0.4; const rotFall = 430; // a full wheel, then the hand gives out
			const theta0 = rotFall - (fallAt + off(c)) / Rpx * 180 / Math.PI; // start angle so he enters from off-screen left
			const tRoll = (fallAt + off(c)) / vRoll; const skid = 0.06 * c.H;
			const S = [["roll", tRoll], ["buckle", 0.32], ["bounce", 0.25], ["lie", 0.8], ["getup", 0.75], ["shake", 1.4], ["turn", 0.3]];
			const tRun = total(S); const xEnd = c.screenW + off(c); const xStand = fallAt + skid;
			const vRun = 650; const acc = 1500; const dur = tRun + accelTime(xEnd - xStand, vRun, acc);
			return {
				duration: dur,
				render (t) {
					if (t >= dur) return DONE;
					const s = seq(t, S);
					if (!s) { // run off, picking up speed
						const tt = t - tRun; const d = accelDist(tt, vRun, acc); const sp = Math.min(vRun, acc * tt);
						return { done: false, x: xStand + d, prims: rigSide(runPose(phaseAt(d, c), lerp(0.35, 1, sp / vRun))) };
					}
					switch (s.name) {
						case "roll": {
							const x = -off(c) + vRoll * s.lt;
							const deg = theta0 + (x + off(c)) / Rpx * 180 / Math.PI;
							return { done: false, x, prims: rigFront({ ...STAR, rot: deg }).prims };
						}
						case "buckle": {
							const u = easeIn(s.u);
							return { done: false, x: fallAt + skid * 0.5 * s.u, prims: rigFront({ ...lerpFront(STAR, SPLAT, ease(s.u)), rot: lerp(rotFall, 452, u) }).prims };
						}
						case "bounce": { // limbs go limp: they flop and settle after the hit
							const w = settle(s.lt, 14, 3, 5); const pose = { ...SPLAT, armL: [SPLAT.armL[0] + w, SPLAT.armL[1] + 1.4 * w], armR: [SPLAT.armR[0] - 0.7 * w, SPLAT.armR[1] - w], legL: [SPLAT.legL[0] - 0.5 * w, SPLAT.legL[1] - w] };
							return { done: false, x: fallAt + skid * lerp(0.5, 1, easeOut(s.u)), prims: rigFront({ ...pose, rot: lerp(452, 450, s.u), dy: -4 * Math.sin(Math.PI * s.u) }).prims };
						}
						case "lie": { // one feeble leg twitch, the rest limp
							const tw = s.u > 0.55 && s.u < 0.8 ? Math.sin((s.u - 0.55) / 0.25 * Math.PI) : 0;
							const w = settle(s.lt, 5, 3, 5);
							return { done: false, x: xStand, prims: rigFront({ ...SPLAT, armL: [SPLAT.armL[0] + w, SPLAT.armL[1] + 1.4 * w], armR: [SPLAT.armR[0] - 0.7 * w, SPLAT.armR[1] - w], legR: [22 + 18 * tw, 14 + 30 * tw], rot: 450 }).prims };
						}
						case "getup": { // the arms lag behind the body and dangle on the way up, slightly slouched
							const ua = ease(clamp01((s.u - 0.25) / 0.75)); const A = lerpFront(SPLAT, STAND, ua);
							const w = 8 * pulse(s.lt - 0.35, 0.5) * (1 - s.u);
							A.armL = [A.armL[0] + w, A.armL[1] + 1.6 * w]; A.armR = [A.armR[0] - 0.6 * w, A.armR[1] - 1.2 * w];
							return { done: false, x: xStand, prims: rigFront({ ...A, rot: lerp(450, 362, ease(s.u)) }).prims };
						}
						case "shake": { // head shakes, the arms swing late and out of phase with it
							const k = 1 - s.u * 0.7; const f = 1 - s.u; const q = TAU * 3.5 * s.lt;
							const aL = -9 + f * (6 * Math.sin(q - 1.6) + 2 * idle(s.lt)); const aR = 9 - f * (4 * Math.sin(q - 2.4) - 2.5 * idle(s.lt, 1.7));
							const fig = rigFront({ ...STAND, armL: [aL, aL + 5 + 6 * f * Math.sin(q - 2.6)], armR: [aR, aR - 2 - 5 * f * Math.sin(q - 3.4)],
								headDx: 2.8 * Math.sin(q) * k, rot: 360 + 2 * f + 3 * Math.sin(TAU * 1.1 * s.lt) * f });
							return { done: false, x: xStand, prims: [...fig.prims, ...dizzy(fig.head, s.lt, r2(1 - clamp01((s.u - 0.7) / 0.3)))] };
						}
						default: // turn to run
							return { done: false, x: xStand, sx: turnSx(s.u), prims: s.u < 0.5 ? rigFront(STAND).prims : rigSide(STAND_SIDE) };
					}
				}
			};
		},

		/** Parachutes in on a bike (pedalling the air), lands, lets the canopy go and rides off. */
		parabike (c) {
			const xLand = c.screenW * 0.36; const y0 = -(c.groundY + 30); // feet start above the top of the screen
			const tDown = 4.6; const S = [["down", tDown], ["land", 0.4]];
			const tRide = total(S); const vRide = 520; const acc = 700; const xEnd = c.screenW + off(c);
			const dur = tRide + accelTime(xEnd - xLand, vRide, acc);
			const WR = 12;
			return {
				duration: dur,
				render (t) {
					if (t >= dur) return DONE;
					const s = seq(t, S);
					let x = xLand; let y = 0; let swayDeg = 0; let crank = 0; let wheel = 0; let bump = 0; let canopy = null;
					const rd = { torso: 30, w: 0, t, dt: -1 };
					if (s && s.name === "down") {
						const u = s.u;
						x = xLand - 0.33 * c.H * (1 - u) + 0.06 * c.H * Math.sin(TAU * 1.3 * u) * (1 - u);
						y = y0 * (1 - u) * (1 - 0.45 * u);
						swayDeg = 7 * Math.sin(TAU * 0.8 * t) * (1 - u);
						crank = crankAt(t); // pedalling the air, easy and uneven
						canopy = { dx: 0, dy: 0, o: 1, release: 0 };
						// Hanging under the canopy: leans back lazily, the near hand lets go and dangles (back on the grip before landing).
						const wl = ease(clamp01(u / 0.15)) * (1 - ease(clamp01((u - 0.8) / 0.17)));
						rd.torso = lerp(30, 14 + 3 * Math.sin(TAU * 0.5 * t), wl); rd.w = wl;
					} else {
						const tl = t - tDown; // since touchdown
						bump = s ? 3.5 * Math.sin(Math.PI * s.u) : 0;
						const tr = Math.max(0, t - tRide); const d = accelDist(tr, vRide, acc);
						x = xLand + d; wheel = d / (WR * c.u); crank = crankAt(tDown) + wheel * 0.55; rd.dt = tl;
						// The canopy sails up and away (screen px, converted into this frame's figure units), lines trailing.
						const o = 1 - clamp01((tl - 0.3) / 1.6);
						if (o > 0) canopy = { dx: (-0.25 * c.H * tl - d) / c.u, dy: (-0.9 * c.H * tl * tl) / c.u - 4 * tl, o, release: ease(clamp01(tl / 0.45)), flutter: Math.sin(TAU * 2 * tl) };
					}
					return { done: false, x, y, rot: swayDeg, pivot: -200, prims: [...(canopy ? chute(canopy) : []), ...bike(crank, wheel, bump, rd)] };
				}
			};

			function crankAt (tt) { return TAU * (0.42 * tt + 0.1 * Math.sin(TAU * 0.33 * tt)); } // ~0.2–0.6 rev/s, uneven

			function bike (crank, wheel, bump, rd) {
				const rear = [-19, -WR]; const front = [21, -WR]; const bb = [-1, -14]; const seat = [-7, -38 + bump]; const head = [15, -36 + bump]; const grip = [17, -43 + bump];
				const pedal = (a) => [bb[0] + 6 * Math.cos(a), bb[1] + 6 * Math.sin(a)];
				const pN = pedal(crank); const pF = pedal(crank + Math.PI);
				const spokes = (o, w) => {
					const p = (a) => `${r2(o[0] + WR * Math.cos(a))} ${r2(o[1] + WR * Math.sin(a))}`;
					return `M ${p(w)} L ${p(w + Math.PI)} M ${p(w + Math.PI / 2)} L ${p(w + 1.5 * Math.PI)}`;
				};
				const hip = [-7, -40 + bump];
				const torso = rd.torso + settle(rd.dt, 7, 2.2, 5); // follow-through bob on landing
				const S = [hip[0] + Math.sin(rad(torso)) * TORSO, hip[1] - Math.cos(rad(torso)) * TORSO];
				const ang = rd.w ? -20 + 14 * Math.sin(TAU * 0.8 * rd.t - 0.9) : 0; // dangles with the canopy sway, a beat late
				const dang = [S[0] + 29 * Math.sin(rad(ang)), S[1] + 29 * Math.cos(rad(ang))];
				const rider = { hip, torso, head: [0, settle(rd.dt - 0.08, 1.2, 2.2, 5)], legN: { to: pN }, legF: { to: pF }, armN: { to: lerpPt(grip, dang, rd.w) }, armF: { to: grip } };
				const r = rigSide(rider); const by = Object.fromEntries(r.map((q) => [q.id, q]));
				return [
					by["r-legF"], by["r-armF"],
					ring("bk-rear", ...rear, WR, 1.8), strokePath("bk-rspk", spokes(rear, -wheel), 0.8), ring("bk-front", ...front, WR, 1.8), strokePath("bk-fspk", spokes(front, -wheel), 0.8),
					stroke("bk-frame", [rear, bb, [seat[0] + 1, seat[1] + 2], rear, [seat[0] + 1, seat[1] + 2], head, bb, head, front, head, grip], 2.2),
					stroke("bk-seat", [[seat[0] - 4, seat[1]], [seat[0] + 4, seat[1]]], 2.6),
					stroke("bk-crank", [pF, bb, pN], 1.8),
					by["r-body"], by["r-head"], by["r-legN"], by["r-armN"], by["r-handF"], by["r-handN"]
				];
			}

			function chute ({ dx, dy, o, release: gone, flutter = 0 }) {
				const P2 = (x, y) => `${r2(x + dx)} ${r2(y + dy)}`;
				const w = 55 - 6 * (1 - o) + 2 * flutter; // spills air as it goes
				const dome = `M ${P2(-w, -165)} Q ${P2(-w, -224)} ${P2(0, -228)} Q ${P2(w, -224)} ${P2(w, -165)} ` +
					`Q ${P2(w * 0.75, -172)} ${P2(w / 2, -165)} Q ${P2(w / 4, -172)} ${P2(0, -165)} Q ${P2(-w / 4, -172)} ${P2(-w / 2, -165)} Q ${P2(-w * 0.75, -172)} ${P2(-w, -165)} Z`;
				const end = lerpPt([5, -63], [dx + 4 * flutter, dy - 120], gone); // the harness; once let go, bunched under the canopy
				return [fillPath("pc-dome", dome, o), ...[-0.9, -0.33, 0.33, 0.9].map((k, i) => stroke(`pc-line${i}`, [[k * w + dx, -166 + dy], end], 0.8, o))];
			}
		},

		/** Moonwalks in from the right, spins twice, freezes up on his toes, moonwalks off left. */
		moonwalk (c) {
			const v = 200; const half = 20 * c.u; // px per half step
			const xStart = c.screenW + off(c); const xMid = c.screenW * 0.5; const xEnd = -off(c);
			const dA = Math.round((xStart - xMid) / half) * half; // finish the first stretch exactly between steps
			const tA = dA / v; const S = [["a", tA], ["spin", 0.7], ["freeze", 1.1], ["unfreeze", 0.25]];
			const tB = total(S); const xB = xStart - dA; const dur = tB + (xB - xEnd) / v;
			return {
				duration: dur,
				render (t) {
					if (t >= dur) return DONE;
					const s = seq(t, S);
					const tSpin = tA + 0.7;
					if (!s) { const d = v * (t - tB); return { done: false, x: xB - d, prims: rigSide(moon(d / half, t, kicks(t - tB))) }; }
					if (s.name === "a") return { done: false, x: xStart - v * s.lt, prims: rigSide(moon(v * s.lt / half, t)) };
					if (s.name === "spin") return { done: false, x: xB, sx: r2(Math.cos(TAU * 2 * s.u)) || 0.05, prims: rigSide(moon(0, t, { sp: Math.sin(Math.PI * s.u), spL: Math.sin(Math.PI * Math.max(0, s.u - 0.1) / 0.9) })) };
					const u = s.name === "freeze" ? ease(Math.min(1, s.u / 0.15)) : 1 - ease(s.u);
					const ua = s.name === "freeze" ? ease(Math.min(1, s.u / 0.3)) : u;
					return { done: false, x: xB, prims: rigSide(toes(u, ua, t, s.name === "freeze" ? kicks(t - tSpin) : null)) };
				}
			};

			/** Arms swinging out during the spin and settling after it / after the freeze (angle offsets, forearm a beat later). */
			function kicks (dt) { return { k: settle(dt, 16, 2.4, 6), kL: settle(dt - 0.07, 16, 2.4, 6), kf: settle(dt - 0.03, 11, 2.1, 6), kfL: settle(dt - 0.1, 11, 2.1, 6) }; }

			/** n = half steps done: one foot up on its toes and still on the floor, the other sliding back flat. Arms loose and unevenly swinging. */
			function moon (n, t, o = {}) {
				const k = Math.floor(n); const u = n - k;
				const rise = ease(Math.min(1, u / 0.2)); // the heels swap over at the start of each half step
				const foot = (x, heel) => ({ ankle: [x, lerp(-1.5, -5.5, heel)], toe: [x + lerp(6, 4.2, heel), lerp(-1.5, -0.2, heel)] });
				const toe = foot(lerp(-9, 9, u), rise); const slide = foot(lerp(9, -9, u), 1 - rise);
				const [a, b] = k % 2 === 0 ? [toe, slide] : [slide, toe];
				const q = Math.PI * n;
				const aN = looseAng(q, { hang: -5, swing: 13, lag: 0.9, bend: 12, flex: 12 });
				const aF = looseAng(q + 2.3, { hang: 3, swing: 8, lag: 1.4, bend: 16, flex: 9 });
				const sp = o.sp || 0; const spL = o.spL || 0; // spin: arms trail outward (≤ 26°)
				aN[0] += 22 * sp + (o.k || 0); aN[1] += 22 * sp + 8 * spL + (o.kL || 0);
				aF[0] += 12 * sp + (o.kf || 0); aF[1] += 12 * sp + 6 * spL + (o.kfL || 0);
				return { hip: [0, -44 + 0.6 * Math.cos(TAU * n)], torso: -3 + 1.3 * Math.sin(TAU * n) + 1.5 * idle(t), legN: { to: a.ankle }, legF: { to: b.ankle }, feet: { N: a.toe, F: b.toe }, armN: aN, armF: aF };
			}
			/** Up on the tips of both feet, leaning back a touch, near hand resting at the hip (elbow out), far arm hanging, gentle sway. */
			function toes (u, ua, t, kk) {
				const m = moon(0, t, kk || {});
				const N = lerpPt(m.legN.to, [1.5, -5], u); const F = lerpPt(m.legF.to, [-1.5, -5], u);
				const armN = [-35 + 4 * idle(t, 0.5), 65 + 3 * idle(t, 1.6)]; const armF = [2 + 4 * idle(t, 2.4), 9 + 5 * idle(t, 3.1)];
				return { hip: [0, lerp(-44, -49, u)], torso: lerp(m.torso, -5 + 2 * idle(t, 2.2), u), legN: { to: N }, legF: { to: F },
					feet: { N: lerpPt(m.feet.N, [N[0] + 2, 0], u), F: lerpPt(m.feet.F, [F[0] + 2, 0], u) },
					armN: [lerp(m.armN[0], armN[0], ua), lerp(m.armN[1], armN[1], ua)], armF: [lerp(m.armF[0], armF[0], ua), lerp(m.armF[1], armF[1], ua)] };
			}
		},

		/** Pogo stick across, with one big backflip hop in the middle. */
		pogo (c) {
			const v = 260; const xStart = -off(c); const xEnd = c.screenW + off(c);
			const NORM = { air: 0.48, ground: 0.13, h: 22 }; const FLIP = { air: 1.0, ground: 0.13, h: 58, flip: true };
			const hops = []; // [start time, kind]
			let t0 = 0; let flipped = false;
			while (xStart + v * t0 < xEnd) {
				const kind = !flipped && xStart + v * (t0 + 0.5) > c.screenW * 0.42 ? (flipped = true, FLIP) : NORM;
				hops.push([t0, kind]); t0 += kind.air + kind.ground;
			}
			const dur = (xEnd - xStart) / v;
			return {
				duration: dur,
				render (t) {
					if (t >= dur) return DONE;
					const cur = at(t); const lag = at(t - 0.07); // the head and torso follow the bounce a beat late
					const dy = -cur.lift + cur.comp; const lagDy = -lag.lift + lag.comp; const late = lagDy - dy;
					const flipLag = cur.spin - lag.spin; // limbs trail a little behind the spin
					return { done: false, x: xStart + v * t, rot: cur.spin, pivot: -48 - cur.lift,
						prims: stick(dy, cur.comp, { late, lagComp: lag.comp, torso: 8 - 0.5 * late - 0.15 * flipLag, wob: settle(cur.dtL, 1, 2.6, 6) }) };
				}
			};

			function at (tt) {
				tt = Math.max(0, tt);
				let i = hops.length - 1; while (i > 0 && hops[i][0] > tt) i--;
				const [ts, k] = hops[i]; const lt = tt - ts;
				let lift = 0; let comp = 0; let spin = 0; let dtL = -1;
				if (lt < k.air) { const u = lt / k.air; lift = 4 * k.h * u * (1 - u); if (k.flip) spin = -360 * ease(clamp01((u - 0.12) / 0.76)); if (i > 0) dtL = tt - (hops[i - 1][0] + hops[i - 1][1].air); }
				else { comp = 5 * Math.sin(Math.PI * Math.min(1, (lt - k.air) / k.ground)); dtL = lt - k.air; }
				return { lift, comp, spin, dtL };
			}

			function stick (dy, comp, o) {
				const X = 6; // the stick stands just in front of him
				const Y = (x, y) => [x, r2(y + dy)];
				const tipY = r2(Math.min(0, dy)); // on the floor the tip stays put while the spring squashes
				const top = -34 + comp; const bot = -16 + comp * 0.2;
				const coil = []; for (let i = 0; i <= 8; i++) coil.push(Y(X + (i % 2 ? 2.8 : -2.8) * (i % 8 ? 1 : 0), lerp(top, bot, i / 8)));
				// Knees soak up the landing (the hip sinks, a beat late); the far hand stays on the bar but its elbow wobbles after each landing.
				const r = rigSide({ hip: Y(-3, -52 + comp * 0.5 + o.lagComp * 0.9), torso: o.torso, head: [0, o.late * 0.45], legN: { to: Y(X - 1, -15) }, legF: { to: Y(X - 3, -15) },
					armN: { to: Y(X + 1, -60) }, armF: { to: Y(X - 1 + 2 * o.wob, -60 - 0.8 * o.wob) } });
				const by = Object.fromEntries(r.map((q) => [q.id, q]));
				return [by["r-legF"], by["r-armF"], by["r-handF"],
					stroke("pg-shaft", [Y(X, -61), Y(X, top)], 2.2), stroke("pg-spring", coil, 1.4), stroke("pg-foot", [Y(X, bot), [X, tipY]], 2.2),
					stroke("pg-bar", [Y(X - 4, -61), Y(X + 4, -61)], 2.4), stroke("pg-peg", [Y(X - 5, -14), Y(X + 3, -14)], 2.4),
					by["r-body"], by["r-head"], by["r-legN"], by["r-armN"], by["r-handN"]];
			}
		},

		/** Skateboards in (two pushes), pops a shove-it over nothing in the middle, lands it, rolls off. Arms hang loose. */
		skate (c) {
			const v = 380; const xStart = -off(c); const xEnd = c.screenW + off(c);
			const tPush = 1.5; const tPop = (c.screenW * 0.42 - xStart) / v;
			const S = [["cruise", tPop], ["crouch", 0.22], ["air", 0.62], ["land", 0.24]];
			const tAir = tPop + 0.22; const tLand = tAir + 0.62;
			const dur = (xEnd - xStart) / v;
			/** The kicking (far) arm swings a little with each push, then settles once he stops pushing. */
			const kick = (tt) => (tt < tPush ? 15 * Math.sin(TAU * ((tt % 0.75) / 0.75)) : settle(tt - tPush, 12, 2.2, 6));
			return {
				duration: dur,
				render (t) {
					if (t >= dur) return DONE;
					const x = xStart + v * t; const s = seq(t, S);
					let crouch = 0; let lift = 0; let tilt = 0; let spinX = 1; let feetUp = 0; let push = null;
					if (s && s.name === "cruise" && t < tPush) { // kick, kick
						const u = (t % 0.75) / 0.75;
						push = u < 0.55 ? [lerp(-2, -26, u / 0.55), 0] : lerpPt([-26, -8], [-9, -6], ease((u - 0.55) / 0.45));
						if (u >= 0.55) push[1] -= 6 * Math.sin(Math.PI * (u - 0.55) / 0.45);
					} else if (s && s.name === "crouch") crouch = 7 * ease(s.u);
					else if (s && s.name === "air") {
						const u = s.u; lift = 4 * 34 * u * (1 - u); crouch = 7 * (1 - ease(Math.min(1, u / 0.25))) + 4 * Math.sin(Math.PI * u);
						tilt = u < 0.35 ? -18 * Math.sin(Math.PI * u / 0.35) : 0; spinX = Math.cos(TAU * ease(u)); feetUp = 9 * Math.sin(Math.PI * u);
					} else if (s && s.name === "land") crouch = 6 * Math.sin(Math.PI * s.u);

					// Arms: hang near the sides, swaying slowly with the board; forearms a beat behind.
					const w = TAU * 0.55 * t;
					const aN = looseAng(w, { hang: 2, swing: 10, lag: 0.9, bend: 10, flex: 10 });
					const aF = looseAng(w + 1.9, { hang: -5, swing: 10, lag: 1.25, bend: 8, flex: 10 });
					const k0 = kick(t); const k1 = kick(t - 0.1);
					aF[0] += k0; aF[1] += k1; // pushing side
					// Pop: one short flail, bigger on the near arm, dropping back by the landing.
					const fN = 40 * pulse(t - tAir, 0.34); const fNL = 40 * pulse(t - tAir - 0.07, 0.34);
					const fF = -20 * pulse(t - tAir - 0.05, 0.38); const fFL = -20 * pulse(t - tAir - 0.12, 0.38);
					aN[0] += fN; aN[1] += fNL + 0.3 * fN; aF[0] += fF; aF[1] += fFL;
					// Landing: arms and torso ring out.
					aN[0] += settle(t - tLand, 16, 2.4, 6); aN[1] += settle(t - tLand - 0.07, 16, 2.4, 6);
					aF[0] += settle(t - tLand - 0.04, -11, 2.4, 6); aF[1] += settle(t - tLand - 0.11, -11, 2.4, 6);
					const torso = (push ? 11 : 5) + 2.5 * idle(t) + settle(t - tLand, 6, 2.3, 6) - 0.1 * fN;
					return { done: false, x, prims: board(-lift, crouch, tilt, spinX, feetUp, push, torso, aN, aF) };
				}
			};

			function bump2 (dt, len) { return dt <= 0 || dt >= len ? 0 : Math.sin(Math.PI * dt / len); }

			function board (dy, crouch, tilt, spinX, feetUp, push, torso, armN, armF) {
				const B = (q) => { const r = rot([q[0] * spinX, q[1]], tilt, 0, -5); return [r[0], r2(r[1] + dy)]; };
				const deck = [[-20, -7.5], [-16, -5], [16, -5], [20, -7.5]].map(B);
				const front = B([9, -6]); const back = B([-9, -6]);
				const footF = [front[0], front[1] - feetUp]; const footB = push ? push : [back[0], back[1] - feetUp];
				const r = rigSide({ hip: [push ? 2 : 0, -47 + crouch + dy - feetUp * 0.6 + (push ? 3 : 0)], torso, legN: { to: footF }, legF: { to: footB }, armN, armF });
				return [...r, stroke("sk-deck", deck, 2.6), dot("sk-w1", ...B([-11, -2.2]), 2.2), dot("sk-w2", ...B([11, -2.2]), 2.2)];
			}
		},

		/** Peeks in from the right edge, ducks out, dashes across right to left, then peeks back in from the left. Arms dangle. */
		peekaboo (c) {
			const S = [["peek", 0.35], ["look", 1.0], ["duck", 0.22], ["wait", 0.55], ["dash", (c.screenW + 2 * off(c)) / 760], ["wait2", 0.6], ["peek2", 0.3], ["look2", 0.8], ["duck2", 0.2]];
			const dur = total(S);
			// Leaning out, the arms hang straight down in the world (near 0°), not forward; a slight sway, the forearms a beat late.
			const lean = (L, look, t, ex = 0) => {
				const k = L / 42; const w = TAU * 0.65 * t;
				const aN = looseAng(w, { hang: -4 + 9 * k, swing: 5 * k, lag: 0.9, bend: 8 + 6 * k, flex: 6 * k });
				const aF = looseAng(w + 2.1, { hang: 4 + 6 * k, swing: 4 * k, lag: 1.3, bend: 10 * k, flex: 5 * k });
				aN[0] += ex; aN[1] += 1.5 * ex; aF[0] -= 0.7 * ex; aF[1] -= ex;
				return { ...STAND_SIDE, torso: L + k * idle(t, 1), head: [0.5 * k * idle(t, 0.4), look + 0.7 * k * idle(t, 2)], armN: aN, armF: aF };
			};
			return {
				duration: dur,
				render (t) {
					const s = seq(t, S);
					if (!s) return DONE;
					const right = c.screenW + 0.14 * c.H; const left = -0.14 * c.H;
					const look = (lt) => 1.5 * Math.sin(TAU * 1.5 * lt);
					switch (s.name) {
						case "peek": return { done: false, x: right, sx: -1, prims: rigSide(lean(42 * ease(s.u), 0, t)) };
						case "look": return { done: false, x: right, sx: -1, prims: rigSide(lean(42 + 3 * Math.sin(TAU * s.u), look(s.lt), t, settle(s.lt, 8, 2.4, 5))) };
						case "duck": return { done: false, x: right, sx: -1, prims: rigSide(lean(42 * (1 - ease(s.u)), 0, t, settle(s.lt, 18, 3, 5))) };
						case "dash": { const d = 760 * s.lt; return { done: false, x: c.screenW + off(c) - d, sx: -1, prims: [...speedLines(phaseAt(d, c), 0.6), ...rigSide(runPose(phaseAt(d, c), 1.1))] }; }
						case "peek2": return { done: false, x: left, prims: rigSide(lean(42 * ease(s.u), 0, t)) };
						case "look2": return { done: false, x: left, prims: rigSide(lean(42, look(s.lt), t, settle(s.lt, 8, 2.4, 5))) };
						case "duck2": return { done: false, x: left, prims: rigSide(lean(42 * (1 - ease(s.u)), 0, t, settle(s.lt, 18, 3, 5))) };
						default: return { done: false, x: -10 * c.H, prims: [] }; // off-screen, waiting
					}
				}
			};
		},

		/** Bolts across in a blind panic, both arms windmilling overhead (the one act where the hands go up on purpose), head jerking, sweat flying. */
		panic (c) {
			const v = 640; const x0 = -off(c); const dur = (c.screenW + 2 * off(c)) / v;
			return {
				duration: dur,
				render (t) {
					if (t >= dur) return DONE;
					const x = x0 + v * t; const ph = phaseAt(x - x0, c);
					const pose = runPose(ph, 1.15);
					// Frantic, unsynchronised flailing: each arm on its own fast rhythm, the forearm whipping around late.
					const wN = TAU * 3.7 * t; const wF = TAU * 4.6 * t + 1.3;
					const flail = (w, mid, amp, lag) => { const up = mid + amp * Math.sin(w) + 18 * Math.sin(2.3 * w + 0.6); return [up, up + 55 + 70 * Math.sin(w - lag)]; };
					pose.armN = flail(wN, 105, 75, 1.1); pose.armF = flail(wF, 95, 80, 0.8);
					pose.torso = 9 + 7 * Math.sin(TAU * 2.4 * t) + 3 * Math.sin(TAU * 5.1 * t);
					pose.head = [2.2 * Math.sin(TAU * 6.3 * t), 1.2 * Math.sin(TAU * 7.1 * t + 1)];
					const sweat = [0, 1, 2].map((i) => { const u = ((t * 2.6 + i / 3) % 1); return dot(`pn-${i}`, -4 - 26 * u - 4 * i, -96 - 14 * i + 22 * u * u, 1.8 * (1 - 0.4 * u), 1 - u); });
					return { done: false, x, prims: [...sweat, ...rigSide(pose)] };
				}
			};
		}
	};

	/** The acts that may play on their own (everything except the phone egg's opinion). */
	const RANDOM = Object.keys(ACTS).filter((k) => k !== "opinion");
	const make = (kind, c) => (ACTS[kind] || ACTS.opinion)(c);

	const api = { make, RANDOM, KINDS: Object.keys(ACTS), rigSide, rigFront, runPose, ik, looseAng, looseArm, settle, idle };
	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.EggActs = api;
})(this);
