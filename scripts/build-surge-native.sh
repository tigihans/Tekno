#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/Library/Python/3.12/bin:/usr/local/bin:$PATH"

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BRIDGE_DIR="$ROOT_DIR/native/tracktion-app/surge_bridge"
BUILD_ROOT="${TEKNO_TRACKTION_BUILD:-$HOME/tekno-tracktion-build}"
BUILD_DIR="$BUILD_ROOT/surge-native-build"
LIB_DIR="$BUILD_ROOT/lib"

mkdir -p "$BUILD_DIR" "$LIB_DIR"

cmake -S "$BRIDGE_DIR" -B "$BUILD_DIR" -G Ninja \
    -DCMAKE_BUILD_TYPE=Release

cmake --build "$BUILD_DIR" --target tekno_surge

cp -f "$BUILD_DIR/libtekno_surge.dylib" "$LIB_DIR/libtekno_surge.dylib"
echo "Built and copied libtekno_surge.dylib -> $LIB_DIR/libtekno_surge.dylib"
