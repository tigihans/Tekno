#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC_DIR="$ROOT_DIR/native/touchbar-app"
APP_NAME="TEkno Sequencer.app"
BUILD_APP="$SRC_DIR/build/$APP_NAME"
DESKTOP_APP="$HOME/Desktop/$APP_NAME"

mkdir -p "$BUILD_APP/Contents/MacOS" "$BUILD_APP/Contents/Resources"

clang -O2 -fobjc-arc \
    -framework Cocoa \
    -framework WebKit \
    "$SRC_DIR/TEknoTouchBar.m" \
    -o "$BUILD_APP/Contents/MacOS/TEknoSequencer"

cp "$SRC_DIR/Info.plist" "$BUILD_APP/Contents/Info.plist"
if [[ -f "$SRC_DIR/AppIcon.icns" ]]; then
    cp "$SRC_DIR/AppIcon.icns" "$BUILD_APP/Contents/Resources/AppIcon.icns"
fi

rm -rf "$DESKTOP_APP"
cp -R "$BUILD_APP" "$DESKTOP_APP"
xattr -cr "$DESKTOP_APP"
codesign --force --deep --sign - "$DESKTOP_APP"

echo "Built, signed, and installed Touch Bar app -> $DESKTOP_APP"
