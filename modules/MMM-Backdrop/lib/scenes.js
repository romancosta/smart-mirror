/* Background scenes: each is a stack of full-screen SVG layers (scenes/<name>/<layer>.svg, back to front).
 * A layer with an effect moves by a slow CSS loop (opacity / transform only, so the GPU does it, not the CPU);
 * the rest never repaint. Loaded by the mirror page (as a script) and by MMM-Control's settings (as a module). */
const BACKDROP_SCENES = {
	beach: { label: "Beach", layers: ["sky", "glints-a:shimmer", "glints-b:shimmer-alt", "sand", "palms:wind"] },
	mountains: { label: "Mountains", layers: ["sky", "stars-a:twinkle", "stars-b:twinkle-alt", "far", "mist-a:drift", "mid", "mist-b:drift-alt", "near"] },
	city: { label: "City", layers: ["sky", "stars-a:twinkle", "reflection:ripple", "buildings", "lights-a:flicker", "lights-b:flicker-alt"] },
	aurora: { label: "Northern lights", layers: ["sky", "stars-a:twinkle", "stars-b:twinkle-alt", "lights-a:aurora", "lights-b:aurora-alt", "shore"] },
	desert: { label: "Desert", layers: ["sky", "stars-a:twinkle", "stars-b:twinkle-alt", "meteor:meteor", "dunes"] }
};
if (typeof module !== "undefined") module.exports = BACKDROP_SCENES;
