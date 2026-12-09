/* Engine-temperature-style gauge geometry for MMM-PiTemp. Pure math, shared by the browser (getScripts) and tests. */
(function (root) {
	"use strict";

	const SWEEP = 60; // needle swings from -60° (C) to +60° (H); 0° = straight up

	/** °C → needle angle in degrees, clamped to the dial. */
	function angleFor (c, minC, maxC) {
		if (c === null || c === undefined || !Number.isFinite(c)) return -SWEEP;
		const f = Math.min(1, Math.max(0, (c - minC) / (maxC - minC)));
		return -SWEEP + f * 2 * SWEEP;
	}

	/** Point on a circle around (cx, cy) at angle a (0° = up, clockwise). */
	function point (cx, cy, r, a) {
		const rad = a * Math.PI / 180;
		return [+(cx + r * Math.sin(rad)).toFixed(2), +(cy - r * Math.cos(rad)).toFixed(2)];
	}

	/** SVG path for the arc between two angles. */
	function arc (cx, cy, r, a0, a1) {
		const [x0, y0] = point(cx, cy, r, a0);
		const [x1, y1] = point(cx, cy, r, a1);
		return `M ${x0} ${y0} A ${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1} ${y1}`;
	}

	/**
	 * Everything the dial needs, for a dial `w` px wide.
	 * @returns {{w, h, cx, cy, r, track, danger, ticks: string[], cLabel: number[], hLabel: number[]}}
	 */
	function layout (w, { minC, maxC, warnC }) {
		const k = w / 170; // every offset below was tuned at 170 px wide, so the dial scales cleanly to any width
		const cx = w / 2; const r = w * 0.4; const cy = r + 6 * k;
		const warnA = angleFor(warnC, minC, maxC);
		const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => {
			const a = -SWEEP + f * 2 * SWEEP;
			const [x0, y0] = point(cx, cy, r - 7 * k, a); const [x1, y1] = point(cx, cy, r - k, a);
			return `M ${x0} ${y0} L ${x1} ${y1}`;
		});
		return {
			w, k, h: Math.round(cy + 10 * k), cx, cy, r,
			track: arc(cx, cy, r, -SWEEP, SWEEP),
			danger: arc(cx, cy, r, warnA, SWEEP),
			ticks,
			needleLen: r - 9 * k,
			cLabel: point(cx, cy, r + 9 * k, -SWEEP - 8),
			hLabel: point(cx, cy, r + 9 * k, SWEEP + 8)
		};
	}

	const api = { SWEEP, angleFor, point, arc, layout };
	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.PiTempGauge = api;
})(this);
