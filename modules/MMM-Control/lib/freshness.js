/* Shared "is this tile out of date?" wording and retry pacing for the data tiles (stocks, sports, tides, fantasy, news).
 * Rule of thumb for every tile: data that hasn't been refreshed since MagicMirror started is shown faded with
 * "Waiting to update" (the clock may still be wrong right after a power cut, so no age is shown then), and data that
 * stopped refreshing later is shown faded with how old it is. */
"use strict";

/** "12 min", "5 h", "3 days" */
function ageText (ms) {
	const min = Math.max(0, Math.round(ms / 60000));
	if (min < 60) return `${Math.max(1, min)} min`;
	const h = Math.round(min / 60);
	if (h < 48) return `${h} h`;
	const d = Math.round(h / 24);
	return `${d} days`;
}

/**
 * The one line a faded tile shows, or null when it's up to date.
 * @param {{stale: boolean, sessionOk: boolean, lastSuccess: string|null, now: Date}} s
 */
function staleText ({ stale, sessionOk, lastSuccess, now }) {
	if (!stale) return null;
	if (!sessionOk || !lastSuccess) return "Waiting to update";
	return `Not updating · last update ${ageText(now - new Date(lastSuccess))} ago`;
}

/** After `failures` failed tries in a row: 30 s, 1 min, 2 min, 4 min … never longer than the normal interval. */
function retryDelay (failures, normal, first = 30 * 1000) {
	if (!failures) return normal;
	return Math.min(normal, first * 2 ** Math.min(failures - 1, 10));
}

module.exports = { ageText, staleText, retryDelay };
