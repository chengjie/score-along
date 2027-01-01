#!/bin/bash
# The public key is part of the application. Keep the corresponding private key outside Git.
set -euo pipefail
cd "$(dirname "$0")/.."
zip=${1:?Pass the path to a packaged ScoreAlong zip or --check-key}
key=${SCOREALONG_UPDATE_KEY:-.release-keys/update.pem}
public=src-tauri/update-public.pem
[[ -f "$key" && -s "$key" ]] || {
  echo 'An update signing key is required. Set SCOREALONG_UPDATE_KEY to the matching private key.' >&2
  exit 1
}
if ! /usr/bin/openssl rsa -in "$key" -pubout 2>/dev/null | cmp -s - "$public"; then
  echo 'Cannot read the signing key or it does not match src-tauri/update-public.pem.' >&2
  exit 1
fi
if [[ "$zip" == --check-key ]]; then
  echo 'Update key pair verified.'
  exit 0
fi
version=$(node -p "require('./package.json').version")
case "${zip##*/}" in
  "ScoreAlong-$version-arm64.zip") SCOREALONG_ARCH=arm64 ;;
  "ScoreAlong-$version-x86_64.zip") SCOREALONG_ARCH=x86_64 ;;
  *) echo "Expected ScoreAlong-$version-{arm64,x86_64}.zip." >&2; exit 1 ;;
esac
source scripts/mac-target.sh
[[ -f "$zip" && -s "$zip" ]] || { echo 'Missing update archive' >&2; exit 1; }
[[ ! -e "$zip.sig" && ! -L "$zip.sig" ]] || { echo 'Signature already exists' >&2; exit 1; }
# Reject a renamed package before signing. Extract only the two known entries.
binary=$(mktemp)
trap 'rm -f "$binary"' EXIT
unzip -p "$zip" ScoreAlong.app/Contents/MacOS/score-along > "$binary"
check_mac_arch "$binary"
test "$(unzip -p "$zip" ScoreAlong.app/Contents/Info.plist | plutil -extract CFBundleShortVersionString raw -)" = "$version"
sig=$(mktemp "$zip.sig.XXXXXXXX")
trap 'rm -f "$binary" "$sig"' EXIT
/usr/bin/openssl dgst -sha256 -sign "$key" -out "$sig" "$zip"
/usr/bin/openssl dgst -sha256 -verify "$public" -signature "$sig" "$zip"
mv -n "$sig" "$zip.sig"
test ! -f "$sig" || { echo 'Signature already exists' >&2; exit 1; }
shasum -a 256 "$zip"
