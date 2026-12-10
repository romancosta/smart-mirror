/* MMM-NowPlaying — a compact "now playing" card (album art, title, artist, progress) while Spotify plays on the mirror.
 * Hidden when nothing plays. It has no data source of its own: the voice assistant (voice/mirror_voice/spotify.py)
 * already follows the Spotify player and MMM-Voice passes each update on as a MUSIC_STATE notification, so the card
 * costs no extra Spotify or Claude requests. */
Module.register("MMM-NowPlaying", {
	defaults: {
		enabled: true, // false = never show the card
		width: 430, // px
		artSize: 104, // px
		staleSeconds: 75 // no update this long (the assistant stopped?) = hide; while music plays it reports every 30 s
	},

	getStyles () { return ["MMM-NowPlaying.css"]; },

	start () {
		this.track = null; // last update from the assistant
		this.receivedAt = 0;
	},

	notificationReceived (n, payload) {
		if (n !== "MUSIC_STATE" || !payload || !this.config.enabled) return;
		this.track = payload.visible ? payload : null;
		this.receivedAt = Date.now();
		this.update();
	},

	/** Where the song is now: the last reported position plus the time since, while it plays. */
	position () {
		const t = this.track;
		const ms = t.progress + (t.playing ? Date.now() - this.receivedAt : 0);
		return Math.max(0, Math.min(t.duration || ms, ms));
	},

	clock (ms) {
		const s = Math.floor(ms / 1000);
		return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
	},

	update () {
		clearInterval(this.timer);
		if (!this.track) return this.updateDom(300);
		this.updateDom(300);
		this.timer = setInterval(() => {
			if (!this.track || Date.now() - this.receivedAt > this.config.staleSeconds * 1000) {
				this.track = null;
				clearInterval(this.timer);
				return this.updateDom(300);
			}
			this.tick();
		}, 1000);
	},

	tick () {
		if (!this.fill) return;
		const t = this.track, pos = this.position();
		this.fill.style.transform = `scaleX(${t.duration ? pos / t.duration : 0})`;
		this.time.textContent = `${this.clock(pos)} / ${this.clock(t.duration)}`;
	},

	getDom () {
		const root = document.createElement("div");
		root.className = "nowplaying";
		this.fill = this.time = null;
		if (!this.track) return root;
		const t = this.track;
		root.style.width = `${this.config.width}px`;
		const label = document.createElement("div");
		label.className = "np-label";
		label.textContent = "NOW PLAYING";
		const row = document.createElement("div");
		row.className = "np-row";
		if (t.art) {
			const art = document.createElement("img");
			art.className = "np-art";
			art.src = t.art;
			art.width = art.height = this.config.artSize;
			art.alt = "";
			row.appendChild(art);
		}
		const text = document.createElement("div");
		text.className = "np-text";
		const title = document.createElement("div");
		title.className = "np-title";
		title.textContent = t.title;
		const artist = document.createElement("div");
		artist.className = "np-artist";
		artist.textContent = t.artist;
		const bar = document.createElement("div");
		bar.className = "np-bar";
		this.fill = document.createElement("div");
		this.fill.className = "np-fill";
		bar.appendChild(this.fill);
		this.time = document.createElement("div");
		this.time.className = "np-time";
		text.append(title, artist, bar, this.time);
		row.appendChild(text);
		root.append(label, row);
		this.tick();
		return root;
	}
});
