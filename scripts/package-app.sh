#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_NAME="${1:-sequencer}"
APP_DIR="$ROOT_DIR/apps/$APP_NAME"
RELEASES_DIR="$ROOT_DIR/releases"
STAMP="$(date +%Y%m%d)"
OUT_ZIP="$RELEASES_DIR/${APP_NAME}-${STAMP}.zip"

if [[ ! -d "$APP_DIR" ]]; then
    echo "Error: app directory not found: $APP_DIR" >&2
    exit 1
fi

mkdir -p "$RELEASES_DIR"
rm -f "$OUT_ZIP"

(
    cd "$ROOT_DIR/apps"
    zip -r -q "$OUT_ZIP" "$APP_NAME" -x "*/.DS_Store" -x "**/.DS_Store"
)

echo "Created $OUT_ZIP"
