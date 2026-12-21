#!/usr/bin/env bash
# Daily Instagram numbers on the Mac, using the working token in the Keychain. Runs at 05:15 Melbourne time,
# before the Content agent at 05:30, so the agents plan from fresh numbers. Read-only calls to Instagram.
set -uo pipefail
cd "$(dirname "$0")/.."
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
get() { security find-generic-password -a "$USER" -s "atomic-reels-$1" -w 2>/dev/null || true; }
export RUNNER_ID=neo-insights
for k in WORKER_URL WORKER_TOKEN PUBLIC_VIDEO_BASE META_ACCESS_TOKEN IG_USER_ID ALERT_URL; do export "$k=$(get "$k")"; done
export ALERT_KIND=${ALERT_KIND:-ntfy}
mkdir -p logs
{ echo "=== insights $(date '+%Y-%m-%d %H:%M:%S %Z') ==="; node src/runner.js insights; } >> logs/insights.log 2>&1
