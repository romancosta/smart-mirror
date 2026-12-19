/* Betting / sportsbook promotions and sponsored posts. Some sports outlets publish these as ordinary feed items
 * ("Best <app> promo code ...: Earn $55 bonus for ..."), so they are dropped from every feed, news or sports. */
"use strict";

const PROMO_RE = new RegExp(String.raw`\b(` + [
	String.raw`promo(tion(al)?)? codes?`, String.raw`bonus codes?`, String.raw`referral codes?`, String.raw`bonus bets?`, String.raw`free bets?`,
	String.raw`bet \$?\d+,? get`, String.raw`first bet`, String.raw`deposit (match|bonus)`, String.raw`no[- ]deposit`, String.raw`sign[- ]?up (bonus|offer)`,
	String.raw`sportsbooks?`, String.raw`betting (odds|picks|lines?|tips|offers?|promos?|apps?|sites?)`, String.raw`best bets?`, String.raw`parlays?`, String.raw`prop bets?`,
	String.raw`sponsored (content|post|by)`, String.raw`paid (post|content|partnership)`, String.raw`advertorial`,
	"kalshi", "polymarket", "draftkings", "fanduel", "betmgm", "caesars sportsbook", "bet365", "betrivers", "espn ?bet",
	"hard rock bet", "fanatics (sportsbook|betting|markets)", "prizepicks", "underdog fantasy", "sleeper picks", "novig", "crypto\\.com (sports|predictions?)"
].join("|") + String.raw`)\b`, "i");
const PROMO_LINK_RE = /\/(betting|sportsbooks?|promo-codes?|bonus-codes?|sponsored)\b|promo-code|bonus-code/i;
const PROMO_CATEGORY_RE = /\b(betting|gambling|sportsbooks?|sponsored|partner content|affiliate)\b/i;

/** True for a headline (and optional link / feed categories) that is a betting promo or sponsored post. */
function isPromo (title, link = "", categories = []) {
	return PROMO_RE.test(title || "") || PROMO_LINK_RE.test(link || "") || (categories || []).some((c) => PROMO_CATEGORY_RE.test(c));
}

module.exports = { isPromo, PROMO_RE };
