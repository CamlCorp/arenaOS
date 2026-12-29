#!/bin/sh
# Installs arenaOS into /Applications and opens it:
#   curl -fsSL https://raw.githubusercontent.com/CamlCorp/arenaOS/main/install.sh | sh
# The app isn't notarized, so macOS blocks a copy downloaded in a browser. It doesn't check one fetched with curl.
set -eu
APP=arenaOS
case "$(uname -m)" in arm64) ARCH=arm64 ;; *) ARCH=x64 ;; esac
[ "$(sysctl -in sysctl.proc_translated 2>/dev/null)" = 1 ] && ARCH=arm64   # a Terminal running under Rosetta
URL="${ARENA_DMG_URL:-https://github.com/CamlCorp/arenaOS/releases/latest/download/$APP-$ARCH.dmg}"
DEST="${ARENA_DEST:-/Applications}"

TMP="$(mktemp -d)"
trap 'hdiutil detach -quiet "$TMP/mnt" 2>/dev/null || true; rm -rf "$TMP"' EXIT
echo "Downloading $APP ($ARCH)…"
curl -fL --progress-bar "$URL" -o "$TMP/app.dmg"
mkdir "$TMP/mnt"
hdiutil attach -quiet -nobrowse -readonly -mountpoint "$TMP/mnt" "$TMP/app.dmg"
ditto "$TMP/mnt/$APP.app" "$TMP/$APP.app"
codesign --verify --deep --strict "$TMP/$APP.app"

# quit a copy that's already installed and running, then replace it (mac.are.na is the app's old name)
for OLD in "$APP" mac.are.na; do
  pkill -f "^$DEST/$OLD.app/Contents/MacOS/$OLD" 2>/dev/null && sleep 1 || true
  rm -rf "$DEST/$OLD.app"
done
mv "$TMP/$APP.app" "$DEST/"
echo "Installed $DEST/$APP.app"
[ -n "${ARENA_NO_OPEN:-}" ] || open "$DEST/$APP.app"
