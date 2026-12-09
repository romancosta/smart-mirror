/* Decides when a random animation plays (lib/schedule.js), tells the screen, and counts it once the screen confirms. */
const NodeHelper = require("node_helper");
const Log = require("logger");
const crypto = require("node:crypto");
const { Schedule } = require("./lib/schedule");

const CHECK_EVERY = 30 * 1000;
const ANSWER_WITHIN = 20 * 1000; // the screen must say "started" this fast or the offer lapses (nothing is counted)

module.exports = NodeHelper.create({
	start () {
		this.schedule = null;
		this.pending = null;
	},

	socketNotificationReceived (notification, payload) {
		if (notification === "EGG_INIT") {
			if (this.schedule || !payload || !payload.random || payload.random.enabled === false || !(payload.random.animations || []).length) return;
			const r = payload.random;
			this.animations = r.animations;
			this.schedule = new Schedule(r, { log: Log });
			setInterval(() => this.check(), CHECK_EVERY).unref?.();
			Log.log(`[MMM-Egg] random animations: ${r.animations.join(", ")}; up to ${r.maxPerDay}/day, ≥${r.minGapMinutes} min apart, ${r.window ? `${r.window.start}-${r.window.end}` : "any time"}; ${this.schedule.state.count} so far today`);
		} else if (notification === "EGG_STARTED" && this.schedule && this.pending && payload && payload.id === this.pending.id) {
			this.schedule.record();
			Log.log(`[MMM-Egg] played ${this.pending.animation} (${this.schedule.state.count} today; next not before ${this.schedule.state.next})`);
			this.pending = null;
		}
	},

	check () {
		if (this.pending && Date.now() - this.pending.at < ANSWER_WITHIN) return;
		this.pending = null;
		if (!this.schedule.due()) return;
		this.pending = { id: crypto.randomUUID(), animation: this.animations[Math.floor(Math.random() * this.animations.length)], at: Date.now() };
		this.sendSocketNotification("EGG_PLAY", { id: this.pending.id, animation: this.pending.animation });
	}
});
