// Stand-in for the Python wrapper. STUB_MODE: ok | errjson | crash | garbage | hang
const fs = require("node:fs");
const path = require("node:path");
const mode = process.env.STUB_MODE || "ok";
if (mode === "hang") setTimeout(() => {}, 60000);
else if (mode === "errjson") { console.log(JSON.stringify({ error: "ValueError: ESPN returned HTML" })); process.exit(1); }
else if (mode === "crash") { console.error("Traceback...\nOSError: [Errno 101] Network is unreachable"); process.exit(3); }
else if (mode === "garbage") console.log("<html>not json</html>");
else {
	const d = JSON.parse(fs.readFileSync(process.env.STUB_FIXTURE || path.join(__dirname, "matchup_week7_2026-11-30.json"), "utf8"));
	console.error("noise on stderr is fine");
	console.log(JSON.stringify({ ...d, _args: process.argv.slice(2) }));
}
