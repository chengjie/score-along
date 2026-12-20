#!/bin/bash
# Rebuild tracked macOS icons after editing the web and sidebar mark.
set -euo pipefail
cd "$(dirname "$0")/.."
command -v rsvg-convert >/dev/null || { echo "Install librsvg to rebuild the icon." >&2; exit 1; }
work=$(mktemp -d "${TMPDIR:-/tmp}/score-along-icons.XXXXXXXX")
iconset="$work/ScoreAlong.iconset"
mkdir "$iconset"
trap 'rm -f "$iconset"/icon_*.png "$work/icon.icns"; rmdir "$iconset" "$work"' EXIT
for size in 16 32 128 256 512; do
  for scale in 1 2; do
    pixels=$((size * scale))
    suffix=''
    if [[ $scale == 2 ]]; then suffix='@2x'; fi
    rsvg-convert -w "$pixels" -h "$pixels" public/mark.svg \
      -o "$iconset/icon_${size}x${size}${suffix}.png"
  done
done
iconutil -c icns "$iconset" -o "$work/icon.icns"
cp "$iconset/icon_512x512.png" src-tauri/icons/icon.png
cp "$work/icon.icns" src-tauri/icons/icon.icns
echo "Updated src-tauri/icons from public/mark.svg"
