#!/bin/bash
# Build STL Viewer and install it to /Applications. macOS only.
set -euo pipefail
cd "$(dirname "$0")"

APP="STL Viewer.app"
BUILT="src-tauri/target/release/bundle/macos/$APP"

pnpm install --frozen-lockfile
pnpm tauri build

osascript -e 'quit app id "xyz.nfunc.stlviewer"' 2>/dev/null || true
sleep 1
rm -rf "/Applications/$APP"
cp -R "$BUILT" "/Applications/$APP"
echo "Installed /Applications/$APP"
