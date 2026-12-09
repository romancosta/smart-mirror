# Phase 17 — easter egg

**Ask:** an unmarked egg at the bottom of the phone page. Tapping it sends a stick figure across the middle of the mirror, left to right. He pauses in the centre, turns to face the viewer, flips the bird, then walks out of frame on the right. News is force-hidden for the duration.

## How
- Phone page:
  - A faint egg outline (inline SVG, grey, 45% opacity, no text) after the Screen section. It's shown only when MMM-Egg is configured.
  - `POST /control/api/egg` goes through the usual auth, CSRF, Origin check and rate limit. It takes no input, returns no message, and emits `CONTROL_ACTION {kind:"egg"}`.
- MMM-Control front end relays it as the `EASTER_EGG` notification.
- `MMM-Egg` has no position. On first play it appends its own fixed, pointer-events-none layer to `<body>`; the layer is visible only while playing.
  - The middle-of-the-screen rule is kept: the figure is there only during the ~10 s act.
  - Taps during the act are ignored.
- News: `hide(300, …, {lockString: "easter-egg"})` on everything in `config.hide` (MMM-CenterNews), then `show` with the same lock at the end.
  - The lock means nothing can bring the news back mid-act. If news was switched off from the phone, its own lock keeps it hidden afterwards.
- Drawing:
  - One SVG of white round-capped strokes, nothing filled, with a non-scaling stroke.
  - Per frame (requestAnimationFrame): one CSS transform (translate + scaleX for the turn) and a few `points`/`d` attribute updates. No layout reads, so it's cheap on the Pi 4.
- `pose.js` is pure and shared by the browser (getScripts) and Node tests:
  - `frame(t)` is the timeline: walk in → pause (the leg swing eases to a stop) → turn (edge-on flip) → raise → hold 2.2 s → lower → turn → walk out (the swing eases back in).
  - `skeleton(frame)` gives the joints: side-view walk cycle with a knee bend and bob; front view with legs apart and the arm raised; then a fist outline with knuckles, a folded thumb and the middle finger extended.

## Verified
- `npm test` passes: 238 tests. New `tests/egg.test.js` covers the timeline, poses, finger placement, controller and config.
- Dev server with Playwright: tapped the egg on the phone page and captured the mirror at 1.2, 1.6, 3.7, 5.2 and 8.8 s (`screenshots/phase17-egg.png`).
  - News opacity went 1 → 0 during the act → 1 afterwards. The phone showed no message.
  - The first version of the gesture read as "pointing", so the hand was redrawn as a proper fist with the middle finger up.
