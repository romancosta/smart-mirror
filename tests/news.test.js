// MMM-CenterNews tests: RSS parsing, filtering, story grouping and ranking, store fail-soft. Driven by real feeds
// captured 2026-12-06 ~2 PM ET (tests/fixtures/news, trimmed to title/link/date/category).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const lib = path.join(ROOT, "modules", "MMM-CenterNews", "lib");
const rss = require(path.join(lib, "rss"));
const { prepare } = require(path.join(lib, "feeds"));
const rank = require(path.join(lib, "rank"));
const { NewsStore } = require(path.join(lib, "store"));
const mmConfig = require(path.join(ROOT, "config", "config.js"));

const NOW = new Date("2026-12-06T19:00:00Z");
const FX = path.join(__dirname, "fixtures", "news");
const xml = (n) => { const f = path.join(FX, `${n}_2026-12-06.xml`); return fs.readFileSync(fs.existsSync(f) ? f : f.replace(/\.xml$/, ".json"), "utf8"); };
const quiet = { warn () {}, error () {}, log () {} };
const newsCfg = mmConfig.modules.find((m) => m.module === "MMM-CenterNews");
const FEEDS = newsCfg.config.feeds;
const FILE_FOR = {
	"https://feeds.bbci.co.uk/news/world/us_and_canada/rss.xml": "bbc-us", "https://feeds.bbci.co.uk/news/world/rss.xml": "bbc-world",
	"https://feeds.content.dowjones.io/public/rss/RSSUSnews": "wsj-us", "https://feeds.content.dowjones.io/public/rss/RSSWorldNews": "wsj-world",
	"https://rss.csmonitor.com/feeds/usa": "csm", "https://rss.csmonitor.com/feeds/world": "csm-world", "https://rss.upi.com/news/top_news.rss": "upi",
	"https://www.newsnationnow.com/feed/": "newsnation", "https://thehill.com/homenews/feed/": "thehill", "https://www.cbsnews.com/miami/latest/rss/main": "cbsmiami",
	"https://www.nbcmiami.com/news/local/feed/": "nbc6", "https://www.cbssports.com/rss/headlines/": "cbssports", "https://sports.yahoo.com/rss/": "yahoosports",
	"https://www.allsides.com/rss/news": "allsides",
	"https://feeds.bbci.co.uk/sport/football/teams/manchester-united/rss.xml": "bbcsport-mufc",
	"https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/news?team=360&limit=50": "espn-mufc",
	"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/news?team=14&limit=50": "espn-heat",
	"https://site.api.espn.com/apis/site/v2/sports/football/nfl/news?team=15&limit=50": "espn-dolphins",
	"https://site.api.espn.com/apis/site/v2/sports/football/college-football/news?team=2390&limit=50": "espn-canes"
};
const parse = (f) => (f.format === "espn" ? rss.parseEspnNews(JSON.parse(xml(FILE_FOR[f.url]))) : rss.parseFeed(xml(FILE_FOR[f.url])));

function allItems () {
	const out = [];
	for (const f of FEEDS) out.push(...prepare(parse(f), f, { now: NOW, maxAgeHours: 24 }));
	return out;
}
const preference = FEEDS.filter((f) => !f.rankOnly).map((f) => f.name);

// ------------------------------------------------------------------ RSS parsing
test("rss: real feeds parse (CDATA, entities, categories, links, dates)", () => {
	const bbc = rss.parseFeed(xml("bbc-us"));
	assert.ok(bbc.length >= 20);
	assert.ok(bbc.every((i) => i.title && /^https:\/\//.test(i.link) && i.date instanceof Date));
	const cbs = rss.parseFeed(xml("cbsmiami"));
	assert.ok(cbs.some((i) => i.categories.includes("Local News")));
	const csm = rss.parseFeed(xml("csm"));
	assert.ok(csm.some((i) => /’/.test(i.title)), "curly quotes decoded");
	for (const f of FEEDS) assert.ok(parse(f).length > 5, FILE_FOR[f.url]);
});

test("rss: zone-less dates (NBC 6) are Eastern wall time; zoned dates exact", () => {
	assert.equal(rss.parseDate("Sun, Dec 06 2026 12:13:13 PM").toISOString(), "2026-12-06T17:13:13.000Z");
	assert.equal(rss.parseDate("Sun, Jul 05 2026 12:00:00 PM").toISOString(), "2026-07-05T16:00:00.000Z", "EDT");
	assert.equal(rss.parseDate("Fri, 04 Dec 2026 12:20:27 EST").toISOString(), "2026-12-04T17:20:27.000Z");
	assert.equal(rss.parseDate("Sun, 06 Dec 2026 06:01:47 -0800").toISOString(), "2026-12-06T14:01:47.000Z");
	assert.equal(rss.parseDate("garbage"), null);
});

test("rss: hostile feed text comes out as plain text only; Atom works; caps apply", () => {
	const evil = `<rss><channel><item><title><![CDATA[<img src=x onerror=alert(1)>Big &lt;script&gt;alert(2)&lt;/script&gt; story]]></title><link>javascript:alert(3)</link><pubDate>Sun, 06 Dec 2026 18:00:00 GMT</pubDate></item></channel></rss>`;
	const [i] = rss.parseFeed(evil);
	assert.doesNotMatch(i.title, /[<>]/);
	assert.match(i.title, /Big .*story/);
	assert.equal(i.link, "", "non-http links dropped");
	const atom = `<feed><entry><title type="html">Atom &amp; co</title><link href="https://x.example/a"/><updated>2026-12-06T18:00:00Z</updated><category term="World"/></entry></feed>`;
	assert.deepEqual(rss.parseFeed(atom)[0], { title: "Atom & co", link: "https://x.example/a", date: new Date("2026-12-06T18:00:00Z"), categories: ["World"] });
	assert.equal(rss.parseFeed("<rss>" + "<item><title>a b c d</title></item>".repeat(500) + "</rss>").length, 120);
	assert.deepEqual(rss.parseFeed("not xml at all"), []);
});

// ------------------------------------------------------------------ filtering
test("feeds: CBS Miami → local items only; opinion/old/filler dropped; sports tagged; prefixes stripped", () => {
	const cbsCfg = FEEDS.find((f) => f.name === "CBS Miami");
	const cbs = prepare(rss.parseFeed(xml("cbsmiami")), cbsCfg, { now: NOW });
	assert.ok(cbs.length > 5 && cbs.every((i) => i.local));
	assert.ok(!cbs.some((i) => /Schumer/.test(i.title)), "CBS's national items are not counted as local");
	assert.ok(cbs.some((i) => i.sports && /College Football Playoff/.test(i.title)), "a local sports story is sports");
	const fake = [
		{ title: "To improve healthcare, unlock the power of nurse practitioners", link: "https://thehill.com/opinion/healthcare/1", date: NOW, categories: ["Opinion"] },
		{ title: "Old story from two days ago here", link: "https://x/1", date: new Date(NOW - 48 * 3600e3), categories: [] },
		{ title: "Live updates: Senate passes the funding bill tonight", link: "https://x/2", date: NOW, categories: [] },
		{ title: "Cowboys vs. Seahawks prediction, odds, time", link: "https://x/3", date: NOW, categories: [] },
		{ title: "Short", link: "https://x/4", date: NOW, categories: [] }
	];
	const out = prepare(fake, { name: "T", sports: false }, { now: NOW });
	assert.deepEqual(out.map((i) => i.title), ["Senate passes the funding bill tonight", "Cowboys vs. Seahawks prediction, odds, time"]);
	assert.equal(prepare(fake.slice(3, 4), { name: "S", sports: true }, { now: NOW }).length, 0, "betting filler skipped for sports feeds");
});

// ------------------------------------------------------------------ grouping + ranking
test("tokens/stems: the same story in different words shares its key terms", () => {
	assert.equal(rank.stem("retirement"), rank.stem("retiring"));
	const a = rank.tokens("Chuck Schumer won’t seek reelection in 2028");
	const b = rank.tokens("Democratic Senate leader Chuck Schumer will not seek re-election in 2028");
	for (const w of ["chuck", "schumer", "seek", "reelection", "2028"]) assert.ok(a.has(rank.stem(w)) && b.has(rank.stem(w)), w);
	assert.ok(!rank.tokens("South Florida weather this week").has("florida"), "local filler words never link stories");
});

test("clustering (real feeds): the big stories gather their outlets; unrelated local stories don't chain", () => {
	const cl = rank.cluster(allItems());
	const find = (re) => cl.find((c) => c.items.some((i) => re.test(i.title)));
	const schumer = find(/Schumer/);
	assert.ok(schumer.sources.size >= 5, [...schumer.sources].join());
	for (const s of ["BBC", "CS Monitor", "UPI", "NewsNation", "The Hill"]) assert.ok(schumer.sources.has(s), s);
	assert.ok(find(/Fort Hood/).sources.size >= 4);
	assert.ok(find(/Pakistan/).sources.size >= 3);
	const pompano = find(/Pompano Beach/);
	assert.deepEqual([...pompano.sources].sort(), ["CBS Miami", "NBC 6"]);
	assert.ok(pompano.items.every((i) => /Pompano/.test(i.title)), pompano.items.map((i) => i.title).join(" | "));
	for (const c of cl) assert.ok(c.items.length < 15, "no runaway mega-cluster");
});

test("pick (real feeds): coverage order, news before sports, local slot, AllSides never shown, centrist headline", () => {
	const top = rank.pick(rank.cluster(allItems()), { now: NOW, count: 6, maxSports: 2, localSlots: 1, maxLocal: 2, preference });
	assert.equal(top.length, 6);
	assert.match(top[0].headline, /Schumer|Fort Hood/);
	assert.ok(top[0].sources >= 5);
	assert.match(top[2].headline, /Pakistan/);
	const firstSports = top.findIndex((s) => s.sports);
	assert.ok(firstSports > 0 && top.slice(firstSports).every((s) => s.sports), "every news story comes before any sports story");
	assert.ok(top.filter((s) => s.sports).length <= 2);
	assert.ok(top.some((s) => s.local), "South Florida story included");
	assert.ok(!top.some((s) => s.source === "AllSides"));
	assert.equal(top.find((s) => /Schumer/.test(s.headline)).source, "BBC", "BBC is first in the preference list");
	assert.equal(top.find((s) => /Fort Hood/.test(s.headline)).headline, "US military executes Fort Hood attacker by firing squad", "the representative headline, not the BBC side story");
	for (const s of top) for (const k of ["score"]) assert.ok(!(k in s));
});

test("pick: local slot replaces the weakest national story; sports never jump ahead of news", () => {
	const mk = (title, source, extra = {}) => ({ title, source, date: NOW, ...extra });
	const clusters = [
		{ items: [mk("A", "BBC"), mk("A2", "WSJ")], sources: new Set(["BBC", "WSJ"]) },
		{ items: [mk("B", "BBC")], sources: new Set(["BBC"]) },
		{ items: [mk("C", "UPI")], sources: new Set(["UPI"]) },
		{ items: [mk("L", "NBC 6", { local: true })], sources: new Set(["NBC 6"]) },
		{ items: [mk("S", "CBS Sports", { sports: true }), mk("S2", "Yahoo Sports", { sports: true }), mk("S3", "CBS Miami", { sports: true })], sources: new Set(["CBS Sports", "Yahoo Sports", "CBS Miami"]) },
		{ items: [mk("X", "AllSides", { rankOnly: true })], sources: new Set(["AllSides"]) }
	];
	const top = rank.pick(clusters, { now: NOW, count: 4, maxSports: 1, localSlots: 1, preference: ["BBC", "WSJ", "UPI"] });
	assert.deepEqual(top.map((s) => s.headline), ["A", "B", "L", "S"], "3-source sports story still after the news; L took C's slot");
});

test("filters (real feeds): election chatter, routine crime, hidden words, off-interest sports are left out", () => {
	const store = new NewsStore({ ...newsCfg.config }, { log: quiet });
	const o = { now: NOW, count: 20, maxSports: 10, localSlots: 1, maxLocal: 10, preference, topics: store.topics, sportsRe: store.sportsRe };
	const before = rank.pick(rank.cluster(allItems()), { now: NOW, count: 20, maxSports: 10, localSlots: 1, maxLocal: 10, preference });
	const after = rank.pick(rank.cluster(allItems()), o);
	const shown = rank.pick(rank.cluster(allItems()), { ...o, count: 6, maxSports: 2, maxLocal: 2 });
	const has = (list, re) => list.some((s) => re.test(s.headline));
	assert.ok(has(before, /Schumer/) && !has(shown, /Schumer/), "re-election/retirement story gone from what's shown");
	assert.ok(!after.some((s) => /Schumer/.test(s.headline) && s.sources > 1), "the 5-outlet retirement story is gone entirely");
	assert.ok(has(before, /Pompano/) && !has(after, /Pompano/), "local shooting gone");
	assert.ok(has(after, /Fort Hood/), "crime story covered by 3+ outlets stays");
	assert.ok(has(after, /Pakistan/), "world news untouched");
	assert.ok(has(after, /College Football Playoff|CFP/), "CFP story stays");
	assert.ok(after.filter((s) => s.sports).every((s) => store.sportsRe.test(s.headline) || s.sources > 1), "sports are about things followed");
	assert.equal(shown.length, 6, "still a full list");
	assert.ok(shown.some((s) => s.local) && !shown.some((s) => s.local && /shot|killed|crash|dies/i.test(s.headline)), "a local story, but not a routine crime one");
	store.setHidden(["Pakistan"]);
	assert.ok(!has(rank.pick(rank.cluster(allItems()), { ...o, hideRe: store.hideRe }), /Pakistan/), "phone-page word hides the whole story");
	const bad = new NewsStore({ ...newsCfg.config, hideTopics: [{ name: "broken", pattern: "(" }] }, { log: quiet });
	assert.equal(bad.topics.length, 0, "a bad pattern is skipped, not fatal");
});

test("your teams: the Man Utd fan protest leads sports the evening it happened, the follow-up the next day; one slot", () => {
	const store = new NewsStore({ ...newsCfg.config }, { log: quiet });
	const rankAt = (now) => {
		const items = [];
		for (const f of FEEDS) items.push(...prepare(parse(f), f, { now, maxAgeHours: 24 }));
		return rank.pick(rank.cluster(items, { teamRe: store.teamRe }), { now, count: 6, maxSports: 2, localSlots: 1, maxLocal: 2, preference, topics: store.topics, sportsRe: store.sportsRe, teamRe: store.teamRe });
	};
	const dayOf = rankAt(new Date("2026-12-06T02:00:00Z")); // Sat 9 PM ET
	const lead = dayOf.find((s) => s.sports);
	assert.ok(lead.team && lead.sources >= 2, JSON.stringify(lead));
	assert.match(lead.headline, /protest|blockade|fans/i);
	const next = rankAt(NOW); // Sun 2 PM ET
	const sports = next.filter((s) => s.sports);
	assert.ok(sports[0].team && /Man Utd|Man United|Manchester United/.test(sports[0].headline), sports[0].headline);
	assert.equal(sports.filter((s) => s.team).length, 1, "one team slot: the CFP story still makes it");
	assert.ok(sports.some((s) => /College Football Playoff|CFP/.test(s.headline)));
	assert.deepEqual(rank.tokens("Man Utd fans protest"), rank.tokens("Manchester United fans protest"));
});

test("ESPN news JSON: headlines only, video skipped, non-http links dropped", () => {
	const items = rss.parseEspnNews({ articles: [
		{ type: "Story", headline: "Glazer &amp; fans <b>talk</b>", published: "2026-12-06T15:43:00Z", links: { web: { href: "https://espn.com/x" } } },
		{ type: "Media", headline: "Video: highlights", published: "2026-12-06T15:00:00Z" },
		{ type: "Story", headline: "Bad link", links: { web: { href: "javascript:alert(1)" } } }
	] });
	assert.deepEqual(items.map((i) => [i.title, i.link]), [["Glazer & fans talk", "https://espn.com/x"], ["Bad link", ""]]);
	assert.equal(items[0].date.toISOString(), "2026-12-06T15:43:00.000Z");
	assert.deepEqual(rss.parseEspnNews(null), []);
});

test("wordsRe: whole words, any case, possessives; regex characters are literal", () => {
	const re = rank.wordsRe(["Schumer", "Man Utd", "a.b"]);
	assert.ok(re.test("Democrats reflect on Schumer’s leadership") && re.test("MAN  UTD sack coach"));
	assert.ok(!re.test("Schumerville") && !re.test("axb") && !re.test("Manchester"));
	assert.equal(rank.wordsRe([]), null);
});

// ------------------------------------------------------------------ store
const STORE_CFG = { ...newsCfg.config, hideTopics: [], count: 6, maxSports: 2, localSlots: 1, maxLocal: 2, staleAfter: 3600e3, requestTimeout: 1000, userAgent: "test" };
const fetchFrom = (failing = new Set(), calls = []) => async (url, opts) => {
	calls.push([url, opts.headers["User-Agent"]]);
	if (failing.has(url)) return { ok: false, status: 503, text: async () => "" };
	return { ok: true, status: 200, text: async () => xml(FILE_FOR[url]) };
};

test("store: fetches every feed, then ranks; a failing feed keeps its last items; most failing → stale", async () => {
	const cacheFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "news-")), "c.json");
	const calls = [];
	const s = new NewsStore(STORE_CFG, { fetchImpl: fetchFrom(new Set(), calls), cacheFile, log: quiet });
	assert.equal(s.view(NOW).message, "Loading headlines…");
	await s.refresh(NOW);
	assert.equal(calls.length, FEEDS.length);
	assert.ok(calls.every(([, ua]) => ua === "test"));
	const v = s.view(NOW);
	assert.equal(v.stale, false);
	assert.equal(v.stories.length, 6);
	assert.match(v.stories[0].headline, /Schumer|Fort Hood/);

	const later = new Date(NOW.getTime() + 20 * 60e3);
	const bbc = new Set(FEEDS.filter((f) => f.name === "BBC").map((f) => f.url));
	const s2 = new NewsStore(STORE_CFG, { fetchImpl: fetchFrom(bbc), cacheFile, log: quiet });
	await s2.refresh(later);
	assert.equal(s2.view(later).stories.find((x) => /Schumer/.test(x.headline)).source, "BBC", "BBC's last good items still count");
	assert.equal(s2.view(later).stale, false, "one outlet down isn't stale");

	const s3 = new NewsStore(STORE_CFG, { fetchImpl: fetchFrom(new Set(FEEDS.map((f) => f.url))), cacheFile, log: quiet });
	await s3.refresh(later);
	const v3 = s3.view(later);
	assert.equal(v3.stale, true);
	assert.equal(v3.stories.length, 6, "still shows the last good stories");
});

test("store: polls only on schedule; removed feeds are purged from the cache", async () => {
	const s = new NewsStore(STORE_CFG, { fetchImpl: fetchFrom(), log: quiet });
	assert.equal(s.needsRefresh(NOW), true);
	await s.refresh(NOW);
	assert.equal(s.needsRefresh(new Date(NOW.getTime() + 5 * 60e3)), false);
	assert.equal(s.needsRefresh(new Date(NOW.getTime() + STORE_CFG.updateInterval)), true);
	const fewer = new NewsStore({ ...STORE_CFG, feeds: FEEDS.slice(0, 2) }, { fetchImpl: fetchFrom(), log: quiet });
	fewer.state = s.state;
	await fewer.refresh(NOW);
	assert.deepEqual(Object.keys(fewer.state.feeds).sort(), FEEDS.slice(0, 2).map((f) => f.url).sort());
});

// ------------------------------------------------------------------ config + rules
test("config: off by default, upper-middle only, center/neutral sources over https, no single partisan outlets", () => {
	assert.equal(require(path.join(ROOT, "modules", "MMM-Control", "lib", "settings")).defaults().news.enabled, false);
	assert.equal(newsCfg.position, "upper_third");
	for (const f of FEEDS) {
		assert.match(f.url, /^https:\/\//, f.name);
		assert.doesNotMatch(`${f.name} ${f.url}`, /fox|cnn|msnbc|breitbart|huffpost|dailywire|newsmax|nytimes|washingtonpost/i, f.name);
	}
	assert.ok(FEEDS.some((f) => f.local), "a South Florida source");
	assert.ok(FEEDS.some((f) => f.rankOnly && f.name === "AllSides"));
	const css = fs.readFileSync(path.join(ROOT, "config", "custom.css"), "utf8");
	assert.match(css, /\.region\.upper\.third \.module:not\(\.MMM-CenterNews\) \{ display: none !important; \}/);
	const src = fs.readFileSync(path.join(ROOT, "modules", "MMM-CenterNews", "MMM-CenterNews.js"), "utf8");
	assert.doesNotMatch(src, /innerHTML|insertAdjacentHTML/);
	const td = fs.readFileSync(path.join(ROOT, "modules", "MMM-TeamDetail", "MMM-TeamDetail.js"), "utf8");
	assert.match(td, /hideWhileOpen: \[[^\]]*"MMM-CenterNews"/, "news steps aside for the team panel");
});

test("betting promos and sponsored posts never show, news or sports", () => {
	const { isPromo } = require(path.join(lib, "promo"));
	const promos = [
		"Best Kalshi promo code CBSSPORTS55: Earn $55 bonus for Vikings vs. Patriots, NFL Thursday Night Football",
		"DraftKings promo code: Bet $5, get $200 in bonus bets for Dolphins game",
		"FanDuel promo: No-deposit offer for NBA Cup",
		"Best sportsbook apps for the College Football Playoff",
		"Heat vs. Knicks betting odds, picks and prediction"
	];
	for (const t of promos) assert.ok(isPromo(t), t);
	const news = [
		"Luigi Mangione must face state murder trial, New York court rules",
		"State-sponsored hackers breach utility networks, officials say",
		"Dolphins place Tua on injured reserve before Patriots game",
		"Zaire Wade, son of Dwyane Wade, charged with attempted murder, per reports"
	];
	for (const t of news) assert.ok(!isPromo(t), t);
	assert.ok(isPromo("Week 15 guide", "https://www.cbssports.com/betting/news/week-15-guide/"), "betting section link");
	const items = promos.concat(news).map((title, k) => ({ title, link: `https://x/${k}`, date: NOW, categories: [] }));
	for (const feed of [{ name: "CBS Sports", sports: true }, { name: "T", sports: false }]) {
		assert.deepEqual(prepare(items, feed, { now: NOW }).filter((i) => promos.includes(i.title)), [], feed.name);
	}
});
