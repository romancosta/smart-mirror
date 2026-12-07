# Phase 13: QR code always on, top centre

- The QR code to the phone page now sits at the **top centre**, nudged 70 px right of centre (`qrOffset`), between the clock and the weather. It's smaller: `qrSize` 130 px (was 240), with a small "MIRROR REMOTE" caption.
- It's **always shown by default**. All timers are gone (`qrSeconds`, `bootQrSeconds`, `bootWindowMinutes`, and the "Show QR for 2 min" button).
- Phone page → Screen → **"QR code on the mirror"** switch hides or shows it.
  - The choice is kept in memory only, never saved. Every MagicMirror start (reboot, `update.sh`, pm2 restart) shows it again.
  - Reloading the mirror page keeps the phone's choice until then.
- Tests: QR on by default, toggle, bad value, a new controller starts shown, no timer keys in config. Checked end to end in the dev server: default visible → off → mirror page reload stays off → on.
- Suite: **206 passing**. Screenshot: `screenshots/phase13-qr-top.png`.
