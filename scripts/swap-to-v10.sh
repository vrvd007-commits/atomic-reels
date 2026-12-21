#!/usr/bin/env bash
# Moves the LIVE runner (~/atomic-reels) to the new version in ~/atomic-reels-v10.
#   bash ~/atomic-reels-v10/scripts/swap-to-v10.sh          -> dry run: shows what would change, touches nothing
#   bash ~/atomic-reels-v10/scripts/swap-to-v10.sh --go     -> does it: backup, copy code, preflight, restart. Rolls back if anything fails.
# Keeps the live data, logs, cache, out, node_modules and assets. Refuses to run close to a post time.
set -uo pipefail
LIVE="$HOME/atomic-reels"; NEW="$HOME/atomic-reels-v10"; BACKUP="$HOME/atomic-reels-pre-v10-$(date +%d%b-%H%M)"
PLIST="$HOME/Library/LaunchAgents/com.atomicacademics.reels.plist"
GO=0; [ "${1:-}" = "--go" ] && GO=1

# 1. Not near a post time (Melbourne slots 07:30 12:30 16:00 19:30): stay 15 min clear before and 12 min after.
now=$((10#$(TZ=Australia/Melbourne date +%H) * 60 + 10#$(TZ=Australia/Melbourne date +%M)))
for slot in 450 750 960 1170; do
  if [ $now -ge $((slot - 15)) ] && [ $now -le $((slot + 12)) ]; then echo "Too close to a post time. Try again just after $(printf '%02d:%02d' $(((slot+13)/60)) $(((slot+13)%60)))."; exit 1; fi
done

RSYNC=(rsync -a --exclude data --exclude logs --exclude cache --exclude out --exclude node_modules --exclude assets --exclude proof --exclude .git)
echo "== What will change in $LIVE (dry run) =="
"${RSYNC[@]}" -n -i --delete-excluded --exclude-from=/dev/null "$NEW/" "$LIVE/" 2>/dev/null | grep -v '^\.' | head -60
[ $GO -eq 0 ] && { echo; echo "Dry run only. Add --go to apply."; exit 0; }

# 2. Preflight needs the secrets from the Keychain.
loadenv() { for k in WORKER_URL WORKER_TOKEN PUBLIC_VIDEO_BASE META_ACCESS_TOKEN IG_USER_ID ELEVENLABS_API_KEY ALERT_URL; do export "$k=$(security find-generic-password -a "$USER" -s "atomic-reels-$k" -w 2>/dev/null)"; done; export ALERT_KIND=ntfy RUNNER_ID=neo; }
rollback() { echo "!! $1. Rolling back."; rsync -a --exclude node_modules --exclude data --exclude logs --exclude cache --exclude out "$BACKUP/" "$LIVE/"; launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null; echo "Rolled back to the old version and restarted it."; exit 1; }

echo "== Backup to $BACKUP =="
rsync -a --exclude node_modules --exclude out --exclude cache "$LIVE/" "$BACKUP/" || { echo "backup failed, nothing changed"; exit 1; }
launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null
echo "== Copy new code =="
"${RSYNC[@]}" "$NEW/" "$LIVE/" || rollback "copy failed"
cd "$LIVE" || rollback "cannot enter live folder"
echo "== Dependencies =="
npm install --no-audit --no-fund >/dev/null 2>&1 || rollback "npm install failed"
node --check src/runner.js && node --check src/agent.js || rollback "code does not load"
echo "== Preflight =="
loadenv
node src/preflight.js | tee /tmp/preflight.out
grep -q '^FAIL' /tmp/preflight.out && rollback "preflight has a FAIL"
echo "== Restart runner =="
launchctl bootstrap "gui/$(id -u)" "$PLIST" || rollback "runner would not start"
sleep 3; launchctl list | grep -i com.atomicacademics.reels || rollback "runner is not listed"
echo; echo "Swap done. Old version kept at $BACKUP. Next: bash $LIVE/scripts/install-doctor.sh and node src/preflight.js --alert-test (with the keychain env)."
