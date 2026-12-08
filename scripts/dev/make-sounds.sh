#!/usr/bin/env bash
# Regenerates the built-in sound cues (modules/MMM-Sounds/sounds/*.wav) from math alone: no samples, no licences.
# Dev-only; the WAVs are committed, so the Pi never runs this. Needs ffmpeg.
# Usage: scripts/dev/make-sounds.sh
set -euo pipefail
OUT="$(cd "$(dirname "$0")/../.." && pwd)/modules/MMM-Sounds/sounds"
mkdir -p "$OUT"
command -v ffmpeg >/dev/null || { echo "ffmpeg is required" >&2; exit 1; }

# make NAME SECONDS EXPR [EXTRA_FILTERS]  — EXPR is an ffmpeg aevalsrc expression of t (seconds)
make () {
	local name="$1" dur="$2" expr="$3" extra="${4:-}"
	local fx="afade=t=in:d=0.005,afade=t=out:st=$(awk "BEGIN{print $dur-0.03}"):d=0.03${extra:+,$extra}"
	ffmpeg -hide_banner -loglevel error -y -f lavfi -i "aevalsrc=exprs='$expr':s=44100:d=$dur" \
		-af "$fx" -ac 1 -ar 44100 -c:a pcm_s16le -map_metadata -1 -fflags +bitexact -flags:a +bitexact "$OUT/$name.wav"
	echo "  $name.wav"
}

# A soft bell partial: frequency F starting at S seconds, decay rate D, gain G.
bell () { echo "if(gte(t,$1), $4*exp(-(t-$1)*$3)*(sin(2*PI*$2*(t-$1)) + 0.35*sin(4*PI*$2*(t-$1)) + 0.1*sin(6*PI*$2*(t-$1))), 0)"; }

echo "Writing $OUT"
# Swooshes: a gliding tone wrapped in breathy noise, swelling in and out (fantasy lead / late lead change).
make lead-up 0.55 "sin(PI*t/0.55)^2*(0.16*sin(2*PI*(260*t + 1100*t*t)) + 0.10*(random(0)-0.5))" "highpass=f=180,lowpass=f=3200"
make lead-down 0.55 "sin(PI*t/0.55)^2*(0.16*sin(2*PI*(860*t - 1100*t*t)) + 0.10*(random(0)-0.5))" "highpass=f=180,lowpass=f=3200"
# Goal: bright two-note rise (E5 → A5).
make goal 0.9 "$(bell 0 659.3 9 0.22) + $(bell 0.14 880 5 0.26)"
# Score (football): short soft horn, a warm chord swelling and fading.
make score 0.7 "min(t/0.06,1)*exp(-max(t-0.35,0)*8)*0.12*(sin(2*PI*220*t)+0.6*sin(2*PI*277.2*t)+0.5*sin(2*PI*330*t)+0.25*sin(4*PI*220*t))" "lowpass=f=1800"
# Opponent scored: low muted thud.
make thud 0.4 "0.55*exp(-t*14)*sin(2*PI*(75*t - 30*t*t))" "lowpass=f=400"
# Tip-off: one soft ding.
make tipoff 1.0 "$(bell 0 698.5 4.5 0.24)"
# End of a quarter: two gentle falling notes (E5 → C5).
make period-end 1.0 "$(bell 0 659.3 8 0.2) + $(bell 0.18 523.3 4.5 0.22)"
# 2:00 left in the 4th: three quiet ticks.
make crunch-time 0.5 "$(bell 0 1046.5 30 0.18) + $(bell 0.14 1046.5 30 0.18) + $(bell 0.28 1046.5 22 0.2)"
# Win: three-note chime (C5 E5 G5).
make win 1.4 "$(bell 0 523.3 6 0.17) + $(bell 0.16 659.3 6 0.17) + $(bell 0.32 784 3.5 0.2)"
