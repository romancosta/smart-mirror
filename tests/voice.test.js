"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter, once } = require("node:events");
const { PassThrough } = require("node:stream");
const { Supervisor, SETUP_EXIT } = require("../modules/MMM-Voice/lib/supervisor");

const quiet = { log () {}, warn () {}, error () {} };

function fakeChild () {
	const c = new EventEmitter();
	c.stdout = new PassThrough(); c.stderr = new PassThrough(); c.stdin = new PassThrough();
	c.kill = () => c.emit("exit", null, "SIGTERM");
	return c;
}

function make (o = {}) {
	const spawned = []; const timers = []; const events = [];
	const s = new Supervisor({
		config: { wakeWord: "hey_jarvis" },
		onEvent: (e) => events.push(e),
		log: quiet,
		exists: () => o.installed !== false,
		spawn: (bin, args, opts) => { const c = fakeChild(); spawned.push({ bin, args, opts, c }); return c; },
		setTimer: (fn, ms) => timers.push({ fn, ms }),
		repo: "/r",
		...o.extra
	});
	return { s, spawned, timers, events };
}

test("not set up: says so and starts nothing", () => {
	const { s, spawned, events } = make({ installed: false });
	s.start();
	assert.equal(spawned.length, 0);
	assert.deepEqual(events, [{ event: "state", state: "off", message: "not set up" }]);
});

test("starts the venv's python with the config, relays JSON lines", async () => {
	const { s, spawned, events } = make();
	s.start();
	const { bin, args, opts, c } = spawned[0];
	assert.equal(bin, "/r/voice/.venv/bin/python");
	assert.deepEqual(args, ["-m", "mirror_voice"]);
	assert.equal(opts.cwd, "/r/voice");
	assert.deepEqual(JSON.parse(opts.env.MIRROR_VOICE_CONFIG), { wakeWord: "hey_jarvis" });
	c.stdout.write('{"event":"state","state":"listen');
	c.stdout.write('ing"}\nnot json\n{"event":"heard","text":"hi"}\n');
	await new Promise((r) => setImmediate(r));
	assert.deepEqual(events, [{ event: "state", state: "listening" }, { event: "heard", text: "hi" }]);
});

test("restarts after a crash with growing waits, but not after a setup problem", () => {
	const { s, spawned, timers } = make();
	s.start();
	spawned[0].c.emit("exit", 1, null);
	assert.equal(timers[0].ms, 1000);
	timers[0].fn();
	spawned[1].c.emit("exit", 1, null);
	assert.equal(timers[1].ms, 2000);
	timers[1].fn();
	spawned[2].c.emit("exit", SETUP_EXIT, null);
	assert.equal(timers.length, 2);
});

test("stop() does not restart", () => {
	const { s, timers } = make();
	s.start();
	s.stop();
	assert.equal(timers.length, 0);
});

test("commands are answered on stdin with the same id", async () => {
	const { s, spawned } = make({ extra: { onCommand: async ({ name, args }) => ({ ok: true, message: `${name}:${args.level}` }) } });
	s.start();
	const { c } = spawned[0];
	c.stdout.write('{"event":"command","id":7,"name":"brightness","args":{"level":30}}\n');
	const [chunk] = await once(c.stdin, "data");
	assert.deepEqual(JSON.parse(chunk), { event: "result", id: 7, ok: true, message: "brightness:30" });
});
