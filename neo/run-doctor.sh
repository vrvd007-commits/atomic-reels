#!/usr/bin/env bash
# The Doctor on the Mac: no model needed. Tells Virren's phone what broke, why, and the exact fix.
set -uo pipefail
cd "$(dirname "$0")/.."
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
get() { security find-generic-password -a "$USER" -s "atomic-reels-$1" -w 2>/dev/null || true; }
export RUNNER_ID=neo-doctor
for k in WORKER_URL WORKER_TOKEN PUBLIC_VIDEO_BASE META_ACCESS_TOKEN IG_USER_ID ELEVENLABS_API_KEY ALERT_URL; do export "$k=$(get "$k")"; done
export ALERT_KIND=${ALERT_KIND:-ntfy}
mkdir -p logs
node src/agent.js doctor --notify >> logs/doctor.log 2>&1
