#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/Library/Python/3.12/bin:/usr/local/bin:$PATH"

REPO_ROOT="/Users/johannesweisstanner/Documents/tekno"
SRC_DIR="$REPO_ROOT/native/tracktion-app"
BUILD_DIR="$HOME/tekno-tracktion-build/app-build"
OUT_APP="$SRC_DIR/build/TEkno Sequencer.app"
DESKTOP_APP="$HOME/Desktop/TEkno Sequencer.app"
SURGE_DYLIB="$HOME/tekno-tracktion-build/lib/libtekno_surge.dylib"
SURGE_DATA="$HOME/tekno-build/data"

INSTALL_DESKTOP=0
for arg in "$@"; do
  case "$arg" in
    --install-desktop) INSTALL_DESKTOP=1 ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

mkdir -p "$BUILD_DIR" "$SRC_DIR/build"

cmake -S "$SRC_DIR" -B "$BUILD_DIR" -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build "$BUILD_DIR" --target TEknoSequencer --parallel

BUILT_APP="$BUILD_DIR/TEknoSequencer.app"
if [[ ! -d "$BUILT_APP" ]]; then
  echo "Expected built bundle at $BUILT_APP" >&2
  exit 1
fi

STAGE_APP="$BUILD_DIR/staged/TEkno Sequencer.app"
rm -rf "$STAGE_APP"
mkdir -p "$STAGE_APP/Contents/MacOS" "$STAGE_APP/Contents/Resources" "$STAGE_APP/Contents/Frameworks"

cp -f "$BUILT_APP/Contents/MacOS/TEknoSequencer" "$STAGE_APP/Contents/MacOS/TEknoSequencer"
chmod +x "$STAGE_APP/Contents/MacOS/TEknoSequencer"
cp -f "$SRC_DIR/Info.plist" "$STAGE_APP/Contents/Info.plist"

if [[ -f "$REPO_ROOT/native/touchbar-app/AppIcon.icns" ]]; then
  cp -f "$REPO_ROOT/native/touchbar-app/AppIcon.icns" "$STAGE_APP/Contents/Resources/AppIcon.icns"
fi

if [[ -f "$SURGE_DYLIB" ]]; then
  echo "Bundling libtekno_surge.dylib..."
  cp -f "$SURGE_DYLIB" "$STAGE_APP/Contents/Frameworks/libtekno_surge.dylib"
else
  echo "Note: $SURGE_DYLIB not found; app will run without bundled Surge XT dylib (dynamic fallback enabled)."
fi

if [[ -d "$SURGE_DATA" ]]; then
  echo "Bundling Surge XT data directory..."
  rsync -a --delete --exclude='._*' --exclude='.DS_Store' "$SURGE_DATA/" "$STAGE_APP/Contents/Resources/surge-data/"
fi

strip_and_sign() {
  local target="$1"
  find "$target" \( -name '._*' -o -name '.DS_Store' \) -delete 2>/dev/null || true
  xattr -cr "$target" 2>/dev/null || true
  xattr -d com.apple.FinderInfo "$target" 2>/dev/null || true
  xattr -d com.apple.fileprovider.fpfs#P "$target" 2>/dev/null || true
  if [[ -f "$target/Contents/Frameworks/libtekno_surge.dylib" ]]; then
    codesign --force --sign - "$target/Contents/Frameworks/libtekno_surge.dylib"
  fi
  codesign --force --deep --sign - "$target"
}

strip_and_sign "$STAGE_APP"
rm -rf "$OUT_APP"
ditto --norsrc --noextattr "$STAGE_APP" "$OUT_APP"
echo "Built and signed: $OUT_APP"

if [[ "$INSTALL_DESKTOP" -eq 1 ]]; then
  rm -rf "$DESKTOP_APP"
  ditto --norsrc --noextattr "$STAGE_APP" "$DESKTOP_APP"
  echo "Installed and signed: $DESKTOP_APP"
fi
