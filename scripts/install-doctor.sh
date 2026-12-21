#!/usr/bin/env bash
# Installs the Doctor job on the Mac (every 30 minutes). Safe to re-run.
set -euo pipefail
cd "$(dirname "$0")/.."
sed "s|__HOME__|$HOME|g" neo/com.atomicacademics.doctor.plist > ~/Library/LaunchAgents/com.atomicacademics.doctor.plist
launchctl bootout "gui/$(id -u)" ~/Library/LaunchAgents/com.atomicacademics.doctor.plist 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/com.atomicacademics.doctor.plist
echo "Doctor installed. Log: $(pwd)/logs/doctor.log"
