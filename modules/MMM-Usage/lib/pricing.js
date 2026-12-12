/* Claude API list prices, USD per million tokens (platform.claude.com/docs/en/about-claude/pricing, checked 2026-12-12).
 * Used to estimate what the mirror's own logged token counts cost. Update here when prices change. */
"use strict";

const PRICES = {
	"claude-sonnet-5-5": { input: 2, write5m: 2.5, write1h: 4, read: 0.1, output: 10 },
	"claude-sonnet-5": { input: 2, write5m: 2.5, write1h: 4, read: 0.2, output: 10 },
	"claude-opus-5-5": { input: 4, write5m: 5, write1h: 8, read: 0.2, output: 20 },
	"claude-opus-5": { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
	"claude-opus-4-8": { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
	"claude-haiku-5-5": { input: 0.1, write5m: 0.125, write1h: 0.2, read: 0.01, output: 0.5 } // prompts up to 100K tokens
};
const UNKNOWN = PRICES["claude-opus-4-8"]; // a model not listed above: priced high rather than low
const SEARCH = 10 / 1000; // web search: $10 per 1,000 searches (result text is already in the input tokens)

const n = (v) => (Number.isFinite(v) && v > 0 ? v : 0);

/** Estimated USD for one model's counts: {input, cached, written, written_1h, output, searches}. */
function cost (model, u) {
	const p = PRICES[model] || UNKNOWN;
	const w1h = Math.min(n(u.written_1h), n(u.written));
	return (n(u.input) * p.input + n(u.cached) * p.read + (n(u.written) - w1h) * p.write5m + w1h * p.write1h + n(u.output) * p.output) / 1e6 + n(u.searches) * SEARCH;
}

module.exports = { PRICES, SEARCH, cost };
