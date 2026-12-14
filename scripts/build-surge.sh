#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TEKNO_BUILD="${TEKNO_BUILD:-$HOME/tekno-build}"

if [[ ! -d "$TEKNO_BUILD/wasm-build" ]]; then
    echo "Error: $TEKNO_BUILD/wasm-build not found." >&2
    exit 1
fi

mkdir -p "$TEKNO_BUILD/wrapper" "$TEKNO_BUILD/stubs"
cp "$ROOT_DIR/engines/surge-wasm/surge_web.cpp" "$TEKNO_BUILD/wrapper/surge_web.cpp"
cp "$ROOT_DIR/engines/surge-wasm/stubs/execinfo.h" "$TEKNO_BUILD/stubs/execinfo.h"

# Ensure ninja and emsdk tools are available
export PATH="$HOME/Library/Python/3.12/bin:$PATH"
# shellcheck source=/dev/null
source "$TEKNO_BUILD/emsdk/emsdk_env.sh"

ninja -C "$TEKNO_BUILD/wasm-build" surge_web
cp "$TEKNO_BUILD/wasm-build/surge_web.js" "$ROOT_DIR/apps/sequencer/surge_web.js"

echo "Built and copied surge_web.js -> $ROOT_DIR/apps/sequencer/surge_web.js"
