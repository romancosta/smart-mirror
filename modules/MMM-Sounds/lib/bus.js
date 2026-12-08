/* In-process event bus between node helpers (they all run in MagicMirror's one Node process). Other modules
 * publish game / fantasy snapshots here; MMM-Sounds decides what, if anything, to play. No listener = no-op. */
"use strict";

const { EventEmitter } = require("node:events");

const KEY = Symbol.for("smart-mirror.sounds.bus"); // one bus even if this file is reached by two paths
globalThis[KEY] = globalThis[KEY] || new EventEmitter().setMaxListeners(20);

module.exports = globalThis[KEY];
