#!/usr/bin/env bash
# One tick on the Mac. Secrets are read from the macOS Keychain; nothing sensitive is stored in files.
set -uo pipefail
cd "$(dirname "$0")/.."
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
get() { security find-generic-password -a "$USER" -s "atomic-reels-$1" -w 2>/dev/null || true; }
export RUNNER_ID=neo
[ -x "$HOME/atomic-venv/bin/python" ] && export PYTHON="$HOME/atomic-venv/bin/python"  # maths checks need sympy
for k in WORKER_URL WORKER_TOKEN PUBLIC_VIDEO_BASE META_ACCESS_TOKEN IG_USER_ID ELEVENLABS_API_KEY ALERT_URL; do export "$k=$(get "$k")"; done
export ALERT_KIND=${ALERT_KIND:-ntfy}
mkdir -p logs
exec /usr/bin/caffeinate -i node src/runner.js tick >> logs/tick.log 2>&1
