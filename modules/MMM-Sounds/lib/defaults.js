/* MMM-Sounds tunables; override any of them in config.js → MMM-Sounds → config. Shared with MMM-Control (phone page). */
"use strict";

module.exports = {
	// event → built-in sound (sounds/<name>.wav), or null for silence. sounds/custom/<event>.wav overrides any of them.
	sounds: {
		"fantasy-lead-us": "lead-up", // swoosh up: we took the fantasy lead
		"fantasy-lead-them": "lead-down", // swoosh down: we lost it
		"goal-us": "goal", // bright two-note rise (soccer)
		"score-us": "score", // short soft horn (football)
		"score-them": "thud", // low muted thud (any opponent score)
		"tipoff": "tipoff",
		"period-end": "period-end",
		"crunch-time": "crunch-time", // 2:00 left in the 4th
		"lead-us": "lead-up", // lead change in the last 2 min (4th / OT)
		"lead-them": "lead-down",
		"final-win": "win", // three-note chime
		"final-loss": null
	},
	// Which events a sport gets: "scores" = every score + final; "key-moments" = tip-off, end of each period,
	// 2:00 left in the 4th, lead changes in the last 2 min, final.
	profiles: { basketball: "key-moments", soccer: "scores", football: "scores" },
	quietHours: { start: "23:00", end: "09:00" }, // nothing plays in between (null = never quiet)
	timeZone: "America/New_York",
	minGapSeconds: 4, // at most one sound this often
	maxQueue: 3, // more pending than this → dropped
	command: ["aplay", "-q"] // plays on the ALSA default = the mirror speakers (/etc/asound.conf)
};
