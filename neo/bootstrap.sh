#!/usr/bin/env bash
# One-time setup on a Mac. Safe to re-run. Does: install tools, fetch code deps, keep the Mac awake, store secrets in the Keychain, start the 5-minute job.
set -euo pipefail
cd "$(dirname "$0")/.."
echo "1/6 Tools"
command -v brew >/dev/null || /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
brew list node >/dev/null 2>&1 || brew install node
brew list ffmpeg >/dev/null 2>&1 || brew install ffmpeg
[ -d "/Applications/Google Chrome.app" ] || brew install --cask google-chrome
echo "2/6 Code dependencies"; npm ci
echo "3/6 Keep this Mac awake and restart after a power cut (asks for your Mac password)"
sudo pmset -a sleep 0 disablesleep 1 autorestart 1 womp 1
echo "4/6 Secrets into the Keychain. Paste each value when asked. Press Enter to skip one you do not have yet. Nothing is shown or saved to a file."
for k in WORKER_URL WORKER_TOKEN PUBLIC_VIDEO_BASE META_ACCESS_TOKEN IG_USER_ID ELEVENLABS_API_KEY ALERT_URL; do
  if security find-generic-password -a "$USER" -s "atomic-reels-$k" >/dev/null 2>&1; then echo "  $k already set"; continue; fi
  read -r -s -p "  $k: " v; echo
  [ -n "$v" ] && security add-generic-password -a "$USER" -s "atomic-reels-$k" -w "$v" -U
done
echo "5/6 Background job (every 5 minutes)"
mkdir -p logs ~/Library/LaunchAgents
sed "s|__HOME__|$HOME|g" neo/com.atomicacademics.reels.plist > ~/Library/LaunchAgents/com.atomicacademics.reels.plist
launchctl unload ~/Library/LaunchAgents/com.atomicacademics.reels.plist 2>/dev/null || true
launchctl load ~/Library/LaunchAgents/com.atomicacademics.reels.plist
echo "6/6 Check"
node src/cli.js formats >/dev/null && echo "Pipeline loads OK"
echo "Done. Logs: logs/tick.log   Stop:  launchctl unload ~/Library/LaunchAgents/com.atomicacademics.reels.plist"
