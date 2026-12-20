/* The sketch wheel's list: every sketch of "I Think You Should Leave" Seasons 1-3, per Netflix's episode guide.
 * Multi-part sketches split across an episode are counted once. Loaded by the mirror (window.WHEEL_SKETCHES) and by
 * the phone page's server (require). A sketch's id is "season.episode.n" (n counts from 1 within the episode), so
 * adding a sketch at the end of an episode, or a new season, keeps the saved "already spun" list valid. */
(function (root) {
	"use strict";
	const EPISODES = [
		[1, 1, "Has This Ever Happened to You?", ["Both Ways", "Has This Ever Happened to You?", "Baby of the Year", "Instagram", "Gift Receipt"]],
		[1, 2, "Thanks for Thinking They Are Cool", ["Biker Guy", "River Mountain High", "Wilson's Toupees", "Pink Bag", "The Man"]],
		[1, 3, "It's the Cigars You Smoke That Are Going to Give You Cancer", ["Which Hand", "Focus Group", "Laser Spine Specialists", "New Joe", "Game Night"]],
		[1, 4, "Oh Crap, a Bunch More Bad Stuff Just Happened", ["Lifetime Achievement", "A Christmas Carol", "Nachos", "Traffic"]],
		[1, 5, "I'm Wearing One of Their Belts Right Now", ["Brooks Brothers", "Choking", "New Printer", "The Day Robert Palins Murdered Me", "Babysitter"]],
		[1, 6, "We Used to Watch This at My Old Work", ["Fenton's Stables and Horse Farm", "Chunky", "Bozo", "Baby Shower", "Party House"]],
		[2, 1, "They said that to me at a dinner.", ["H.D. Vac Part II", "Corncob TV", "Prank Show", "Little Buff Boys", "Ghost Tour"]],
		[2, 2, "They have a cake shop there, Susan, where the cakes just look stunning.", ["The Capital Room", "Dan Flashes", "Diner Wink", "The Shops at the Creeks", "Baby Cries"]],
		[2, 3, "You sure about that? You sure about that, that's why?", ["Grambles Lorelei Lounge", "Crashmore – Trailer", "H.D. Vac Commercial", "Crashmore – Junket", "Qualstarr Trial"]],
		[2, 4, "Everyone just needs to be more in the moment.", ["Wife Joke", "Friend's Weekend", "Calico Cut Pants"]],
		[2, 5, "Didn't you say there was gonna be five people at this table?", ["Parking Lot", "Del Frisco's Double Eagle", "Joanie's Birthday", "Little Buff Boys Competition", "Mars Restaurant"]],
		[2, 6, "I need a wet paper towel.", ["Dave Suit", "Driver's Ed", "Tammy Craps", "Big Wave", "Claire's"]],
		[3, 1, "That was the Earth telling me I'm supposed to be doing something great.", ["Barley Tonight", "Mortal Enemies", "Summer Loving", "Dad Video", "Designated Driver"]],
		[3, 2, "I can do whatever I want.", ["Supermarket Swap", "Darmine Doggy Door", "Ponytail", "Eggman Game", "Sitcom Taping"]],
		[3, 3, "Cut to: We're chatting about this at your bachelor party.", ["Silent Show", "First Date", "ABX Heart Monitor", "Drive Thru", "Robert's Christmas Birthday"]],
		[3, 4, "So now every time I'm about to do something I really want to do, I ask myself, 'Wait a minute, what is this?'", ["Jenna's Bad Day", "Pacific Proposal Park", "Gelutol", "Summer Loving Farewell Package", "Children's Choir"]],
		[3, 5, "Don't just say 'relax,' actually relax.", ["Bloody Eyeball", "Photo Booth", "Talk About My Kids"]],
		[3, 6, "When I first thought of this, you didn't even have hands up there — you were just walking straight up the wall.", ["Banana Breath", "Metal Motto Search", "Don Bondarley", "Tasty Time Vids"]]
	];
	const SKETCHES = [];
	for (const [season, episode, title, names] of EPISODES) {
		names.forEach((name, i) => SKETCHES.push({ id: `${season}.${episode}.${i + 1}`, season, episode, title, name }));
	}
	const SEASONS = [...new Set(SKETCHES.map((s) => s.season))];
	const api = { SKETCHES, SEASONS, byId: (id) => SKETCHES.find((s) => s.id === id) || null };
	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.WHEEL_SKETCHES = api;
}(this));
