# Smart mirror (MagicMirror² on a converted Lululemon Mirror)

Raspberry Pi 4B → HDMI0 → LVDS board → 40" 1080p panel hung in **portrait**, behind two-way glass.
Pure black, white/grey text, clear centre for your reflection. Top-left: clock + UNH. Top-right: weather, 5-day forecast and high tides. Bottom: sports, then your fantasy matchup.

| Module | Source | Key? |
|---|---|---|
| Clock, current weather, 5-day forecast (33019) | NWS via MagicMirror's built-in `weathergov` provider | none |
| Sports: Man Utd (all competitions), Heat, Canes, Dolphins | ESPN public API (`modules/MMM-TeamSchedule`) | none |
| Team detail panel (from the phone): standings, last/next 5, headlines | ESPN public API (`modules/MMM-TeamDetail`) | none |
| Top stories (off by default; phone toggle), ranked by how many center-rated outlets cover them | BBC, WSJ, CS Monitor, UPI, NewsNation, The Hill, CBS Miami, NBC 6, CBS/Yahoo Sports (RSS; `modules/MMM-CenterNews`) | none |
| UNH price / change / market status | Nasdaq → Yahoo → Finnhub (`modules/MMM-Stock`) | none (Finnhub optional) |
| Today's high tides | NOAA CO-OPS station 8722979 Hollywood Beach (`modules/MMM-Tides`) | none |
| Fantasy basketball: both scores, projected week finals, win probability | ESPN (public league) via your `fantasy-basketball-gm` model, run on the Pi (`modules/MMM-Fantasy`) | none |
| Phone page: stock picker, team details, news toggle, screen on/off (`modules/MMM-Control`) | LAN only, optional PIN | none |
| API usage: the limit closest to being reached (Claude balance, monthly budget, ElevenLabs credits) beside the temperature gauge; full table by day/week/month/year from the phone or by voice (`modules/MMM-Usage`) | Claude cost estimated from the voice assistant's own token log at list prices (`lib/pricing.js`); ElevenLabs plan API | the voice keys (optional Anthropic Admin key, organization accounts only: `setup-voice.sh --usage-key`) |
| Phone control (module show/hide) | MMM-Remote-Control, LAN only | none |

Pinned versions (`versions.env`): MagicMirror v2.38.0, MMM-Remote-Control v6.2.0, Node 22, pm2 7.1.2, fantasy-basketball-gm commit `a6d301b`.

---

## 1. Flash the microSD (Windows PC)

Use the **new** card. Do not use the card that runs "Steven".

1. Install **Raspberry Pi Imager** from <https://www.raspberrypi.com/software/> and open it.
2. **Device:** Raspberry Pi 4.
3. **OS:** *Raspberry Pi OS (other)* → **Raspberry Pi OS Lite (64-bit)**. (Lite on purpose: no desktop panels or pop-ups to show through the glass.)
4. **Storage:** pick the new card. Check the size and name carefully before continuing.
5. In the customisation / settings screens (Imager shows them as "Customisation", "OS customisation" or "Edit settings", depending on version), set exactly:
   - **Hostname:** `mirror`
   - **Username:** `admin`, with a password you will remember
   - **Wi-Fi:** optional. Ethernet needs nothing here. If you will use Wi-Fi, enter your network name and password and set the Wi-Fi country to **US**. If you skip this, you can join a network later from your phone (see "Moving / changing Wi-Fi").
   - **Time zone:** `America/New_York` (or the capital city "New York"), **keyboard:** `us`
   - **Services / Remote access:** enable **SSH**, password authentication
6. **Write**, wait for "verified", remove the card.

## 2. First boot

1. Card into the Pi, **Ethernet** into the Pi.
2. Connect the LVDS board to the Pi's **HDMI0 port** (the micro-HDMI port nearest the USB-C power connector), then power on.
3. Wait about 2 minutes for the first boot. You may see a text console; that is normal at this stage.
4. On your PC open **PowerShell** and connect (accept the fingerprint prompt by typing `yes`):

```powershell
ssh admin@mirror.local
```

If `mirror.local` does not resolve, find the Pi's IP address in your router's device list and use `ssh admin@<that address>` instead.

## 3. Install (on the Pi, in the SSH session)

Copy-paste this whole block. It asks three or four questions, and every question has a default you can accept with Enter.

```bash
sudo apt-get update && sudo apt-get install -y git
git clone --branch ccr-45e196d3-4g3bnt https://github.com/romancosta/smart-mirror.git ~/smart-mirror
~/smart-mirror/install.sh
```

(`ccr-45e196d3-4g3bnt` is the branch this was built on. After it is merged to `main`, drop `--branch ccr-45e196d3-4g3bnt`. `update.sh` follows whichever branch is checked out.)

The install takes about 10 to 15 minutes. It is safe to re-run if anything is interrupted. It will:

- install the display stack (`labwc` compositor, `wlr-randr`, `wlopm`), Electron's libraries, Node 22 and pm2;
- install MagicMirror and the modules, with this repo's `config/` linked in;
- set console autologin → labwc → MagicMirror, with the rotation applied;
- set the Wi-Fi country to US, turn Wi-Fi power saving off, and set up a password-protected **setup hotspot** so you can join a new Wi-Fi network from your phone, with no keyboard (see "Moving / changing Wi-Fi");
- turn on sound through the mirror's speakers (3.5 mm jack, volume 55%; see "Sound");
- turn off console screen blanking and, if you accept the default, force HDMI0 to 1920×1080@60 (this is the usual cure for "no signal" on LVDS boards);
- register MagicMirror with pm2 so it starts on every boot.

When it asks to reboot, answer `y`. After about a minute the mirror appears.

**Phone page:** on a phone on the same Wi-Fi, scan the small QR code at the top of the mirror (between the clock and the weather), or open **`http://mirror.local:8080/control`**. From there: change the stock (and keep up to 6 favorites), open a team's detail panel or the fantasy matchup, turn the news on/off, turn the screen on/off, and set the brightness. The QR code is always on; its size and position are `qrSize` / `qrCenterX` / `qrCenterY` in the `MMM-Control` block. **Guest Wi-Fi QR:** save your own Wi-Fi QR image on the Pi as `~/smart-mirror/data/wifi-qr.jpg` (or `.png` / `.svg` / `.webp`; it stays out of git because it contains the password). A "Guest Wi-Fi QR on the mirror" switch then appears on the phone page's screen controls; it appears to the left of the remote QR (`wifiCenterX`) and is off again after a restart. Size / crop: `wifiSize` / `wifiCrop` in the `MMM-Control` block. If a phone can't resolve `.local`, use the address the QR code opens (or `hostname -I` on the Pi): `http://<that address>:8080/control`. The older module show/hide page is still at `http://mirror.local:8080/remote.html`.

**Optional PIN for the phone page** (asks; just Enter = no PIN; changing it logs out every phone):

```bash
~/smart-mirror/scripts/set-control-pin.sh
```

## 4. Daily use

```bash
pm2 status                      # is it running?
pm2 logs magicmirror --lines 50 # recent log
pm2 restart magicmirror         # restart after editing config
~/smart-mirror/update.sh        # pull the latest version and restart
```

`update.sh` keeps your local edits (it stashes and re-applies them), checks the config before restarting, and rolls back if the check fails.

---

## 5. Change teams, ticker, location, rotation

All of it lives in `~/smart-mirror/config/config.js`. Open it with `nano ~/smart-mirror/config/config.js` (save with Ctrl+O then Enter, exit with Ctrl+X), then `pm2 restart magicmirror`.

**Stocks (up to 5):** easiest from the phone page, Info tab: add a ticker (it checks that the symbol returns a quote first), move it up or down, remove it, or tap a favorite. The mirror shows them as a small table with today's mini chart per stock; text gets a step smaller for each stock added. Or over SSH (this also clears the list picked on the phone):

```bash
~/smart-mirror/scripts/set-ticker.sh MOD AAPL SPY
```

**Location** (prompts for a US ZIP; updates weather coordinates and lets you pick the nearest NOAA tide station):

```bash
~/smart-mirror/scripts/set-location.sh
```

**Teams.** Search ESPN for the team (prompts you), then paste the printed line into the `TEAMS` list at the top of `config.js`, replacing or adding to a line there. Add a `standings` entry (see the existing teams) for the detail panel's table:

```bash
~/smart-mirror/scripts/find-team.sh
```

Soccer clubs print `league: "all"`, which includes the league, domestic cups and European games. Add `includeFriendlies: false` to a team to hide preseason friendlies.

**Off-season:** a team disappears from the sports rows when its season ends and returns 7 days before its next game, preseason included. Switch: phone page → Info → Sports. Defaults: `hideOffseason` and `offseasonLeadDays` in the `MMM-TeamSchedule` block.

**Rotation** is a setting in `~/smart-mirror/.env` (`MIRROR_ROTATION=0|90|180|270`); see "Rotation is wrong" below.

**Other tunables**, all in `config.js`: refresh intervals (`updateInterval`, `liveUpdateInterval`, `intervals`), the "stale" threshold (`staleAfter`), clock format, module positions, tide units and datum, weather options. The `SITE` block at the top holds latitude, longitude and time zone.

**Fantasy league / team / schedule.** In `config.js`, the `MMM-Fantasy` block holds `leagueId`, `teamId`, the poll `windows` (ET; default weekdays 7 PM to 1 AM, weekends noon to 1 AM) and `updateInterval` (10 min). Outside the windows it keeps showing the last result and refreshes every 2 hours. The league ID is the number in your ESPN league URL; your team ID is in `https://fantasy.espn.com/basketball/team?leagueId=<id>&teamId=<id>`. To pick up a newer version of your model, change `FBGM_COMMIT` in `versions.env`, then run `~/smart-mirror/update.sh`.

**Team detail panel:** how long it stays up is `panelSeconds` in the `MMM-Control` block; rows, game count, headline count/rotation are in the `MMM-TeamDetail` block. Each team's `standings` list (in `TEAMS`) sets which table(s) it shows; two or more give a toggle on the phone page.

**News sources:** the `feeds` list in the `MMM-CenterNews` block (order = whose headline is preferred), plus `count`, `maxSports`, `localSlots`, `maxAgeHours`. See `PHASE_10_NOTES.md` for why each outlet was picked.

**Fantasy matchup panel:** on the phone page, Teams → "Fantasy matchup" shows today's games for both sides (status, points) for `panelSeconds`. The records next to the names come from ESPN. See `PHASE_12_NOTES.md`.

**Your teams in the news:** `followedTeams` in the `MMM-CenterNews` block. A story about them that 2+ outlets cover leads the sports section.

**News filters:** on the phone page, "Hide stories mentioning" takes any word or name. Story types to skip (`hideTopics`: election chatter, routine crime/accidents) and the sports you follow (`sportsInterests`) are in the same `MMM-CenterNews` block. See `PHASE_11_NOTES.md`.

**Optional Finnhub key** (a third stock-price fallback; you almost certainly don't need it):

```bash
read -r -s -p "Finnhub API key (get one free at https://finnhub.io/register): " K; echo
echo "FINNHUB_API_KEY='$K'" >> ~/smart-mirror/.env && chmod 600 ~/smart-mirror/.env && pm2 restart magicmirror
```

---

## Overheat protection

The mirror is a closed box next to a TV power board, so the Pi checks its own temperature **every 5 minutes**. At 80°C it writes a warning; at **85°C** (the Pi's rated maximum) it checks again 30 seconds later and, if it is still that hot, **powers itself off cleanly**. A single bad reading never shuts it down. After a heat shutdown the screen stays dark until you unplug the mirror, let it cool, and plug it back in. The first check after a start is 5 minutes in.

- Why did it shut off? `cat /var/log/mirror-heat-guard.log` (warnings and shutdowns, kept across restarts)
- Every check: `journalctl -u mirror-heat-guard`
- Temperature right now: `vcgencmd measure_temp`
- Change the limit: edit `HEAT_LIMIT_C` in `scripts/mirror-heat-guard.service`, then `~/smart-mirror/update.sh`
- Turn it off: `sudo systemctl disable --now mirror-heat-guard.timer`

`install.sh` and `update.sh` install it (`scripts/install-heat-guard.sh`).

## Easter egg

The faint, unlabeled egg at the very bottom of the phone page sets it off. A little white character (round head, bean body, stick limbs) strolls in from the left across the middle of the mirror, slow and loose-armed. He stops in the centre, turns to face you, and shares his strong opinion, fist thrust straight at you. The fist swells as it comes toward you and ends up in front of his chest, bigger than his head. Then he turns back and strolls off the right edge.
- It takes about 12 s; the gesture itself lasts 1.5 s.
- **Random cartwheel:** the same character also cartwheels across the screen (about 4 s) by himself, at random.
  - At most 5 a day, and at least 60 min apart, so never two in the same hour.
  - Only between 8 AM and 10 PM, and not while a team or fantasy panel is on screen.
  - After each one, the next is planned 60 min plus a random 1–300 min later, so most days get 3 to 5 and some get 2.
  - The day's count and the last time are saved in `~/smart-mirror/data/egg-schedule.json` (not in git), so restarting the mirror can't reset the limits.
  - Tune it in `config.js` → `MMM-Egg` → `random` (`maxPerDay`, `minGapMinutes`, `extraMinutesMax`, `window`; `enabled: false` turns it off). Tapping the phone egg doesn't count toward these limits. The news widget is hidden for that time and comes back afterwards; nothing else on screen changes.
- Taps while it's playing are ignored.
- Size, speed and how long he holds the gesture: `MMM-Egg` in `config/config.js`. Remove that block to retire the egg; it then disappears from the phone page too.

## Pi temperature

A small car-style temperature gauge under the stock ticker shows the Pi's CPU temperature.
- The dial runs from **C** (30 °C / 86 °F) to **H** (85 °C / 185 °F, where the overheat guard powers the Pi off). A bright band marks the danger zone from 75 °C (167 °F); the Pi 4 starts throttling at 80 °C.
- The needle glides to each new reading. The number underneath (`Pi 144°F`) turns bright white inside the danger zone.
- It reads `/sys/class/thermal/thermal_zone0/temp` every 15 s: one tiny file read, no network, no subprocess, so the cost is nothing measurable.
- If a reading fails, the last value stays with "◌ stale".
- Settings: `MMM-PiTemp` in `config/config.js` (`updateInterval`, `units`, `minC`, `warnC`, `maxC`; `width` in px).

## Sound

The mirror's speakers (its original amp board) are wired to the Pi 4's **3.5 mm headphone jack**, not HDMI. In ALSA that's card `Headphones` (bcm2835), device **`plughw:CARD=Headphones,DEV=0`**. Left and right were checked on the Pi on 2026-12-08.

`install.sh` sets it up through `scripts/setup-audio.sh`, which is safe to run on its own and to re-run. It:
- installs `alsa-utils` and adds you to the `audio` group;
- makes sure `dtparam=audio=on` is in `/boot/firmware/config.txt` (this turns the jack on; a reboot is needed if it was off; the original is kept as `config.txt.mirror-backup`);
- writes `/etc/asound.conf` so `Headphones` is the default sound device for MagicMirror and anything else. It picks the card by **name**, because card numbers change when HDMI audio comes and goes;
- sets the volume and saves it with `alsactl store`, so it survives a power cut (on its own, the system only saves the volume on a clean shutdown).

```bash
~/smart-mirror/scripts/test-audio.sh        # says "Front Left" (left speaker) then "Front Right" (right); 15 s max
~/smart-mirror/scripts/set-volume.sh 55     # 0-100; sets it, saves it across power cuts, remembers it in .env
```

**Volume gotcha:** always use amixer's mapped scale (`-M`), which matches what you hear. `set-volume.sh` does this for you. The Pi's raw percentage is linear in decibels, so raw 40% is about -60 dB, which is nearly silent. Mapped 55% (about -11.6 dB) is the comfortable level found on this mirror. By hand, that's `amixer -c Headphones -M sset PCM 55% unmute && sudo alsactl store`. The level for a fresh install is `MIRROR_VOLUME` in `.env` (default 55).

No sound? Look at the "audio" section of `~/smart-mirror/scripts/diagnose.sh`. It shows the cards, the level and mute state, the `audio` group, `dtparam=audio=on` and the default device.

### Sound cues (MMM-Sounds)

Short, quiet sounds when something happens. Played with `aplay` on the speakers above; nothing on screen.

| When | Sound |
|---|---|
| Fantasy: you take the lead / lose it | swoosh up / swoosh down |
| Heat: tip-off, end of each quarter, 2:00 left in the 4th | soft ding, two falling notes, three ticks |
| Heat: lead changes hands in the last 2 min of the 4th (or OT) | swoosh up / down |
| Man Utd goal | bright two-note rise |
| Dolphins / Canes score | soft horn |
| Any opponent score (Man Utd, Dolphins, Canes) | low thud |
| Any of your teams wins | three-note chime (a loss is silent) |

- **On/off, test and volume:** phone page → Sounds. The switch is saved; Test plays any sound right away. The **Volume** slider (mapped scale, like `set-volume.sh`) plays a short ding at the new level. Its level is saved and re-applied each time MagicMirror starts; running `set-volume.sh` clears it so the script's level wins.
- **Quiet hours:** 11 PM–9 AM by default (`quietHours` in `config/config.js` → MMM-Sounds). Test plays still work.
- **No pile-ups:** at least 4 s between sounds, at most 3 waiting, one sound per game per update (the most important), and nothing for what already happened when the mirror (re)starts.
- **How fast:** games are checked every minute while live; fantasy every 5 min inside its windows.
- **Your own sounds:** drop `modules/MMM-Sounds/sounds/custom/<event>.wav` on the Pi (e.g. `goal-us.wav`, `final-loss.wav`) and restart. That folder is gitignored, so licensed clips never reach the public repo. Event names are in the phone page's Test list.
- The built-in sounds are generated from math by `scripts/dev/make-sounds.sh` (ffmpeg), so they're free to redistribute.

### Voice assistant (MMM-Voice + `voice/`)

Say **"Hey Mirror"** (or "Hey Jarvis" until the custom phrase is set up), then ask anything. A soft chime means it's listening. Claude writes a short, spoken-style answer and a natural ElevenLabs voice reads it, starting as soon as the first sentence is ready. After an answer it keeps listening for about 6 s, so you can follow up without the wake word. A small pill at the bottom of the screen shows **Listening… / Thinking… / Speaking**, with what it heard underneath.

- **Mirror commands:** talk normally. "Turn off the screen", "turn the brightness down a bit" (about 10 points), "brightness to 30 percent", "add Nvidia to my stocks", "expand my fantasy league", "show the Heat", "hide news about crypto", "turn the volume up a bit", "do a moonwalk". It can do only what the phone remote can (Screen, Info, Sound, Fun tabs), through the same checks, and it confirms each change in a few words. Turn it off with `commands: false`.
- **Greetings:** after the wake word it says one of the `greetings` lines in `config/config.js` → MMM-Voice (empty list = a chime). Phone page → Sound → **Voice greetings** (tap to open) sets how often each comes up; lines on Auto split what's left evenly. Saved in `data/settings.json`, used from the next greeting on.
- **Set up (once):** plug the USB mic into the Pi, then `~/smart-mirror/scripts/setup-voice.sh`. It installs the Python parts, lets you test the mic (talk for 4 s, hear it back), asks for your **Anthropic** and **ElevenLabs** API keys and a Voice ID (typing is hidden), checks them, plays a test line and restarts the mirror.
- **"Hey Mirror" wake word (once):** sign in at console.picovoice.ai (free personal account). Under Porcupine, type `Hey Mirror`, train it, and download it for **Raspberry Pi**. Copy the `.ppn` file to the Pi (`scp <file>.ppn admin@<pi-address>:~/`), then run `~/smart-mirror/scripts/setup-voice.sh --wake-word` and paste the AccessKey from the console's main page. The file is stored as `data/wake-word.ppn`. Without it the mirror answers to "Hey Jarvis". To change the phrase, train a new one and repeat these steps.
- **New keys or a new voice:** `~/smart-mirror/scripts/setup-voice.sh --keys`.
- **Ending a conversation:** say "never mind", "stop" or similar. Speech not meant for the mirror (TV, people talking) ends it silently (`ignoreBackground`), and the wake word is needed again after 4 follow-ups (`maxFollowUps`).
- **Keys** are stored only in `~/smart-mirror/data/voice.env` (mode 600, gitignored, never printed or logged).
- **No echo:** the plain USB mic can't cancel echo, so it's ignored while anything plays on the speakers (its own voice, game sounds) and for a moment after. It can't be interrupted mid-answer; wait for it to finish or let it time out.
- **Settings:** `config/config.js` → MMM-Voice (wake word sensitivity, follow-up time, model, web search, voice). The rest: `DEFAULTS` in `voice/mirror_voice/assistant.py`.
- **Cost:** about 1¢ per question to Claude (plus about 1¢ per web search), and ElevenLabs characters (free plan: ~20 min of speech a month).
- **Not working?** `pm2 logs magicmirror --lines 50 | grep MMM-Voice` shows what it heard and any problem (missing mic, rejected key, quota).

## 6. Moving / changing Wi-Fi

Ethernet and Wi-Fi both work. If both are connected, Ethernet is used (NetworkManager gives it the higher priority).

### Easiest: the setup hotspot (no keyboard, no computer)

**The setup hotspot exists only when there is no Ethernet and no Wi-Fi connection.** With Ethernet plugged in, or while connected to Wi-Fi, nothing is broadcast. A small guard service checks every 5 seconds; if the mirror has had neither Ethernet nor a Wi-Fi connection for 60 seconds (you've moved, or the Wi-Fi password changed), it starts the hotspot and **shows instructions on the mirror screen**. Plug Ethernet in and the hotspot is shut down immediately. Watch it decide with `journalctl -u mirror-wifi-guard -f`.

1. On your phone, join the Wi-Fi network **`mirror-setup-NNN`** (the three digits are shown on the mirror). Use the password shown on the mirror. If you've lost it:

```bash
sudo grep ap_password /etc/comitup.conf
```

2. A sign-in page should open by itself. If not, open **http://10.41.0.1** in your phone's browser.
3. Pick your network, enter its password, and submit. The hotspot disappears and the mirror joins your network within about a minute. The instructions vanish from the screen once it is connected.

The hotspot is also password-protected, because phones on it can reach the mirror's remote-control page. It doesn't flash up at boot: the mirror gets 60 seconds to join a saved network first. If you'd rather never have it, answer `no` to the hotspot question in `install.sh` (or run `~/smart-mirror/scripts/setup-wifi.sh --no-hotspot`), or turn it off later with `sudo systemctl disable --now mirror-wifi-guard comitup`.

### With a keyboard or SSH: `nmcli`

(If you change network while connected over Wi-Fi, your SSH session will end; reconnect with `ssh admin@mirror.local` once the Pi is on the new network.)

See what's around, with signal strength (the `*` marks the network you're on):

```bash
nmcli -f IN-USE,SSID,SIGNAL,BARS,CHAN,RATE dev wifi list --rescan yes
```

Join a new network (it asks for the name and password; hidden input):

```bash
read -r -p "Network name (SSID): " SSID; read -r -s -p "Password: " PW; echo
sudo nmcli dev wifi connect "$SSID" password "$PW" ifname wlan0
```

For a hidden network, add `hidden yes` to the end of that `nmcli` command.

List saved networks, set which one is preferred (higher number wins), forget one:

```bash
nmcli -f NAME,TYPE,AUTOCONNECT,AUTOCONNECT-PRIORITY connection show
read -r -p "Network to prefer: " N; sudo nmcli connection modify "$N" connection.autoconnect-priority 10
read -r -p "Network to forget: " N; sudo nmcli connection delete "$N"
```

Which network am I on, and what's my address?

```bash
nmcli -t -f GENERAL.CONNECTION dev show wlan0; hostname -I
```

### Signal strength check

One-screen summary (add `-w` to refresh every 2 seconds while you move the mirror or an antenna around):

```bash
~/smart-mirror/scripts/wifi-status.sh
```

Or the raw numbers:

```bash
iw dev wlan0 link
```

Read the `signal:` line: **-50 dBm or higher** is excellent, **-60** very good, **-67** good enough for streaming, **-70** fair, **-80 or lower** will drop out. If it's weak, try moving the router closer, or force the 5 GHz band if the Pi is within range (`sudo nmcli connection modify "$SSID" 802-11-wireless.band a`; use `bg` for 2.4 GHz, and `sudo nmcli connection up "$SSID"` to apply). 2.4 GHz reaches further; 5 GHz is faster.

### Check what the installer set

```bash
iw dev wlan0 get power_save   # should say: Power save: off
iw reg get                    # should include: country US
```

If dropouts continue, look for disconnect events:

```bash
journalctl -u NetworkManager --since "1 hour ago" --no-pager | grep -i -E "disconnect|deauth|roam|fail" | tail -20
```

To apply the settings to an existing install (or after changing country), re-run: `~/smart-mirror/scripts/setup-wifi.sh` (add `--no-hotspot` to skip the hotspot). The hotspot starts after the next reboot.

## 7. Security (the basics)

The mirror is a normal home gadget behind your router, not exposed to the internet. What protects it:

- **LAN-only access.** MagicMirror only answers devices on your home network (`192.168.x.x`, `10.x.x.x`, `172.16-31.x.x`). Never port-forward 8080 or 22 on your router.
- **The phone remote can't change the mirror.** MMM-Remote-Control's web page has no password, and out of the box could rewrite the mirror's config, install code, or shut it down for anyone on your network. `MMM-RemoteGuard` blocks all of that: your phone can still show/hide modules, turn the monitor on and off, and change brightness. Anything bigger needs SSH.
- **The phone page (`/control`) can only change a few validated settings** (ticker, favorites, news on/off, which table, screen on/off/brightness). It never writes `config.js`, code or CSS and never installs anything. It refuses requests from other web sites (Origin check, CSRF token, Host check), rate-limits, and takes an optional PIN (`scripts/set-control-pin.sh`).
- **Wi-Fi setup hotspot:** password-protected and present only when there is no Ethernet and no Wi-Fi.
- **Automatic security updates** are on (Debian security patches, daily, no forced reboots).
- **Secrets** (`.env`, hotspot password) are readable only by their owner.

**One optional step worth doing: SSH keys.** The `admin` user has passwordless `sudo`, so an SSH password is effectively the mirror's root password. Use a long, unique password at minimum. Better: switch SSH to keys. On your Windows PC (PowerShell; press Enter at the prompts to accept defaults):

```powershell
if (-not (Test-Path $HOME\.ssh\id_ed25519)) { ssh-keygen -t ed25519 }
type $HOME\.ssh\id_ed25519.pub | ssh admin@mirror.local "mkdir -p ~/.ssh && chmod 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys"
ssh admin@mirror.local "echo key login works"
```

The last command must work **without asking for a password**. Then, on the Pi, turn passwords off (it refuses if no key is installed, so you can't lock yourself out):

```bash
~/smart-mirror/scripts/harden-ssh.sh
```

Keep your current SSH window open until you've opened a second one and confirmed it still logs in.

## 8. Troubleshooting

### No signal on HDMI0

1. Make sure the cable is in **HDMI0** (nearest the USB-C power port), and the LVDS board is powered.
2. See whether the Pi detects anything (over SSH):

```bash
for f in /sys/class/drm/card*-HDMI-A-*/status; do echo "$f: $(cat "$f")"; done
cat /boot/firmware/cmdline.txt
```

3. `cmdline.txt` should contain `video=HDMI-A-1:1920x1080@60e`. If it doesn't, re-run the installer and answer `yes` to forcing HDMI. Or set it by hand:

```bash
source ~/smart-mirror/scripts/lib/common.sh
SUDO=sudo cmdline_set /boot/firmware/cmdline.txt "video=HDMI-A-1:1920x1080@60e" && sudo reboot
```

4. Undo everything the installer changed in `cmdline.txt`:

```bash
sudo cp /boot/firmware/cmdline.txt.mirror-backup /boot/firmware/cmdline.txt && sudo reboot
```

5. Check power: `vcgencmd get_throttled` should print `throttled=0x0`. Anything else means an under-voltage supply, which causes flicker and dropouts. Use a 5V/3A supply.
6. Still nothing: plug the same LVDS board into a laptop. If that fails too, the problem is the board or panel, not the Pi.

### Rotation is wrong (sideways or upside-down)

Flip 90↔270. Copy-paste; it asks and applies immediately, with no reboot:

```bash
read -r -p "Rotation (0/90/180/270) [270]: " R; R=${R:-270}
source ~/smart-mirror/scripts/lib/common.sh && env_set ~/smart-mirror/.env MIRROR_ROTATION "$R"
~/smart-mirror/scripts/apply-display.sh
```

If it errors with "no Wayland socket", the compositor isn't running; see "Screen stays on the text console" below.

### Screen stays on the text console, or goes black after boot

```bash
cat /tmp/mirror-display.log      # rotation script output
pm2 logs magicmirror --lines 60  # MagicMirror output
tail -3 ~/.profile               # should contain the smart-mirror block that runs labwc on tty1
```

If `pm2` shows the app online but the screen is black, Electron may need software rendering. This is the usual fix:

```bash
echo "ELECTRON_EXTRA_FLAGS='--disable-gpu'" >> ~/smart-mirror/.env && pm2 restart magicmirror
```

If the log mentions the sandbox, use `ELECTRON_EXTRA_FLAGS='--no-sandbox'` the same way.

### A module shows stale data

First, run the all-in-one report. It checks the version, clock, network, every data source, and prints each module's last error:

```bash
~/smart-mirror/scripts/diagnose.sh
```

The manual steps below do the same piece by piece.

- The sports, stock and tide modules show a dim **◌ stale** marker and keep the last good data when their source can't be reached. The built-in weather module has no marker, so a frozen forecast means the same thing.
- Find out which source is failing:

```bash
pm2 logs magicmirror --lines 200 --nostream | grep -E "MMM-(TeamSchedule|Stock|Tides)|weathergov" | tail -20
```

- Test each source directly (each should print `200`):

```bash
for u in \
  "https://api.weather.gov/points/26.007,-80.1219" \
  "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/14/schedule" \
  "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=predictions&station=8722979&date=today&datum=MLLW&time_zone=lst_ldt&units=english&interval=hilo&format=json&application=smart_mirror"; do
  printf '%s  ' "$(curl -s -o /dev/null -w '%{http_code}' -A 'smart-mirror-check' "$u")"; echo "$u" | cut -c1-70; done
curl -s -o /dev/null -w 'nasdaq %{http_code}\n' -H 'Accept: application/json' -A 'Mozilla/5.0' "https://api.nasdaq.com/api/quote/UNH/info?assetclass=stocks"
```

- No `200`s at all: no internet or DNS (`ping -c1 1.1.1.1`, `getent hosts api.weather.gov`) or a wrong clock (`timedatectl`; it should say `System clock synchronized: yes`, because TLS fails with a wrong date).
- Only Nasdaq fails: the stock module falls back to Yahoo automatically. Only ESPN fails: the sports rows go stale until it recovers.
- Reset the modules' saved data if something looks wrong after a long outage:

```bash
rm -rf ~/smart-mirror/modules/MMM-*/cache && pm2 restart magicmirror
```

### Fantasy block says "unavailable" or "stale"

```bash
pm2 logs magicmirror --lines 200 --nostream | grep MMM-Fantasy | tail
python3 ~/smart-mirror/modules/MMM-Fantasy/python/matchup_json.py --fbgm-dir ~/fantasy-basketball-gm --league-id 153490 --team-id 31 --season 2027
```

The second command runs the model directly (it takes 15 to 60 seconds). It prints JSON on success or an error you can read. Common causes: `~/fantasy-basketball-gm` missing (re-run `~/smart-mirror/scripts/setup-magicmirror.sh`), ESPN unreachable, or the league has been made private. In that case, put your ESPN cookies in `~/smart-mirror/.env` as `ESPN_S2='...'` and `SWID='...'`, then `pm2 restart magicmirror`. The block shows the last good score between polls, so it's normal for it to be up to 10 minutes old inside a window and hours old outside one.

### Phone can't open the remote page

- Use `http://mirror.local:8080/remote.html`. Some Android versions can't resolve `.local`; use the Pi's IP address (`hostname -I` on the Pi).
- Access is restricted to your LAN (192.168.x.x, 10.x.x.x, 172.16-31.x.x). Guest Wi-Fi networks that isolate clients can't reach it.
- Shutdown/reboot over the API are blocked by default (Remote-Control's `secureEndpoints`). Use SSH for those.
- Monitor off/on from the remote uses `wlopm`. Whether it works depends on the LVDS board honouring HDMI power signalling; if it doesn't, use your smart plug.

### Where things are

| What | Where |
|---|---|
| Your config | `~/smart-mirror/config/config.js` (linked into MagicMirror) |
| Look and feel (colours, fonts) | `~/smart-mirror/config/custom.css` |
| Settings that aren't in git | `~/smart-mirror/.env` (rotation, speaker volume, optional Finnhub key, optional `CONTROL_PIN`) |
| Sound device / saved volume | `/etc/asound.conf` (default = card `Headphones`), `/var/lib/alsa/asound.state` (`alsactl store`) |
| What the phone page saved | `~/smart-mirror/data/settings.json` (ticker, favorites, news on/off, sounds on/off and volume, table choice; delete it to reset) |
| MagicMirror itself | `~/MagicMirror` (pinned; managed by `install.sh` / `update.sh`) |
| Voice assistant keys and voice | `~/smart-mirror/data/voice.env` (written by `setup-voice.sh --keys` / `--wake-word`; never commit or share) |
| Custom wake word | `~/smart-mirror/data/wake-word.ppn` (Picovoice keyword file, Raspberry Pi version) |
| Your own sound clips | `~/smart-mirror/modules/MMM-Sounds/sounds/custom/<event>.wav` (gitignored) |
| Modules written for this mirror | `~/smart-mirror/modules/MMM-TeamSchedule`, `MMM-Stock`, `MMM-Tides` |

## Development and tests (any machine with Node 22)

```bash
npm run dev:setup    # local MagicMirror copy in ./MagicMirror (server only, no Electron)
npm test             # 100+ tests: modules, config, scripts, installer dry-run, updater
npm run dev:server   # http://localhost:8080  (then: npm run screenshot -- http://localhost:8080 out.png)
~/smart-mirror/install.sh --dry-run --yes   # prints what the installer would do, changes nothing
```

Per-phase design notes, API verification and decisions are in `PHASE_0_NOTES.md` … `PHASE_18_NOTES.md`.

## Not built yet (future phases)

The "Steven" voice assistant / microphone · presence-based wake · screen on/off schedule (a smart plug works for now).
