// scripts/patch-magicmirror.js: weathergov starts its fetcher after a retried init (blank weather after a boot without Wi-Fi).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { applyPatches, PATCHES, MARK } = require(path.join(__dirname, "..", "scripts", "patch-magicmirror.js"));

function fakeMM (body) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mm-"));
	const f = path.join(dir, PATCHES[0].file);
	fs.mkdirSync(path.dirname(f), { recursive: true });
	fs.writeFileSync(f, body);
	return { dir, f };
}

test("applies once, then is a no-op; an upstream change is skipped, not broken", () => {
	const quiet = () => {};
	const { dir, f } = fakeMM(`try {\n\t\t\tawait this.#fetchWeatherGovURLs();\n${PATCHES[0].find}\n\t\t} catch (error) {}`);
	assert.deepEqual(applyPatches(dir, quiet), [[PATCHES[0].file, "applied"]]);
	const once = fs.readFileSync(f, "utf8");
	assert.ok(once.includes(MARK) && once.includes("this.fetcher.startPeriodicFetch(0)"));
	assert.deepEqual(applyPatches(dir, quiet), [[PATCHES[0].file, "already"]]);
	assert.equal(fs.readFileSync(f, "utf8"), once);
	const other = fakeMM("something else entirely");
	assert.deepEqual(applyPatches(other.dir, quiet), [[PATCHES[0].file, "no-match"]]);
	assert.equal(fs.readFileSync(other.f, "utf8"), "something else entirely");
	assert.deepEqual(applyPatches(path.join(dir, "nope"), quiet), [[PATCHES[0].file, "missing"]]);
	fs.rmSync(dir, { recursive: true });
	fs.rmSync(other.dir, { recursive: true });
});
