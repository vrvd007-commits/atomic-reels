#!/usr/bin/env bash
# Installs the daily Insights job on the Mac (05:15). Safe to re-run. Does not touch the posting runner.
set -euo pipefail
cd "$(dirname "$0")/.."
sed "s|__HOME__|$HOME|g" neo/com.atomicacademics.insights.plist > ~/Library/LaunchAgents/com.atomicacademics.insights.plist
launchctl bootout "gui/$(id -u)" ~/Library/LaunchAgents/com.atomicacademics.insights.plist 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/com.atomicacademics.insights.plist
echo "Insights job installed (daily 05:15). Log: $(pwd)/logs/insights.log"
