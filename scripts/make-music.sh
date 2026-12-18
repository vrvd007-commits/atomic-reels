#!/usr/bin/env bash
# Generates three ORIGINAL royalty-free music beds with FFmpeg (synthesised here, so no third-party licence is involved).
# Each is a 60s loop: soft pad + a gentle pulse. Replace or add tracks any time by dropping files in assets/music.
set -euo pipefail
cd "$(dirname "$0")/.."; mkdir -p assets/music
mk() { # name  root_hz  pulse_bpm
  local n=$1 r=$2 bpm=$3
  local f3 f5; f3=$(python3 -c "print($r*1.25992)"); f5=$(python3 -c "print($r*1.49831)")
  local beat; beat=$(python3 -c "print(60/$bpm)")
  ffmpeg -y -loglevel error \
    -f lavfi -i "sine=f=$r:d=60:r=44100" -f lavfi -i "sine=f=$f3:d=60:r=44100" -f lavfi -i "sine=f=$f5:d=60:r=44100" \
    -f lavfi -i "sine=f=$(python3 -c "print($r*2)"):d=60:r=44100" \
    -filter_complex "[0][1][2]amix=inputs=3:normalize=0,tremolo=f=0.15:d=0.4,lowpass=f=1400[pad];[3]volume='0.5*pow(max(0,sin(2*PI*t/$beat)),6)':eval=frame,lowpass=f=900[pulse];[pad][pulse]amix=inputs=2:weights=1 0.35:normalize=0,aecho=0.7:0.5:90:0.25,loudnorm=I=-22:TP=-3,afade=t=in:d=1,afade=t=out:st=58:d=2" \
    -c:a aac -b:a 160k "assets/music/$n.m4a"
}
mk bed-calm-a 196 84; mk bed-focus-b 220 96; mk bed-bright-c 246.94 108
cat > assets/music/LICENCE.txt <<'TXT'
bed-calm-a, bed-focus-b, bed-bright-c were synthesised by scripts/make-music.sh from plain sine waves and effects.
They contain no third-party material and are free for any use by Atomic Academics.
Add any licensed track here with a line recording its source and licence.
TXT
ls -la assets/music
