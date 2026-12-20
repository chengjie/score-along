#!/bin/bash
# No upload, signing, or network request without the explicit --submit mode.
set -euo pipefail
cd "$(dirname "$0")/.."
case "${1:-}" in
 --check|--submit) ;;
 *) echo 'Use --check for offline preflight, --submit for Apple notarization.' >&2; exit 2 ;;
esac
base="$PWD/src-tauri/target/release/bundle"
version=$(node -p "require('./package.json').version")
identifier=$(node -p "require('./src-tauri/tauri.conf.json').identifier")
origin="$base/macos/ScoreAlong.app"
test "$(plutil -extract CFBundleShortVersionString raw "$origin/Contents/Info.plist")" = "$version"
test "$(plutil -extract CFBundleIdentifier raw "$origin/Contents/Info.plist")" = "$identifier"
codesign --verify --deep --strict "$origin"
lipo "$origin/Contents/MacOS/score-along" -verify_arch arm64
cmp licenses/SOURCES.md "$origin/Contents/Resources/licenses/SOURCES.md"
test -s "$origin/Contents/Resources/licenses/ThirdParty.txt"
plutil -lint src-tauri/Entitlements.plist
/usr/bin/openssl rsa -pubin -in src-tauri/update-public.pem -noout
if [[ "$1" = --check ]]; then
  if [[ -n "${SCOREALONG_UPDATE_KEY:-}" || -e .release-keys/update.pem ]]; then
    bash scripts/sign-update.sh --check-key
  else
    echo 'No private key provided. Skipped update key pairing. Signing requires SCOREALONG_UPDATE_KEY.'
  fi
  echo 'Local preflight passed. No upload.'
  exit 0
fi

# Only submit the public build. Locally imported weights can also have sidecars.
check_public_bundle() {
  local bundle="$1" weights
  weights=$(find "$bundle" -iname '*.onnx*' -print)
  if [[ -z "$weights" && -d "$bundle/Contents/Resources/models" ]]; then
    weights=$(find "$bundle/Contents/Resources/models" ! -type d ! -name README.md -print)
  fi
  if [[ -n "$weights" ]]; then
    echo 'Refusing to submit a bundle containing local model resources. Rebuild from a clean checkout.' >&2
    exit 1
  fi
}
check_public_bundle "$origin"
bash scripts/sign-update.sh --check-key
xcrun --find notarytool
xcrun --find stapler
: "${APPLE_IDENTITY:?Set APPLE_IDENTITY to the Developer ID Application identity}"
: "${NOTARY_PROFILE:?Set NOTARY_PROFILE to a notarytool keychain profile name}"
[[ "$APPLE_IDENTITY" == 'Developer ID Application: '* ]] || exit 2
security find-identity -v -p codesigning | grep -F "\"$APPLE_IDENTITY\""
work=$(mktemp -d "$base/notary.XXXXXXXX")
app="$work/ScoreAlong.app"
ditto "$origin" "$app"
check_public_bundle "$app"
codesign --force --options runtime --timestamp --sign "$APPLE_IDENTITY" --entitlements src-tauri/Entitlements.plist "$app"
codesign --verify --deep --strict --verbose=2 "$app"
ditto -c -k --sequesterRsrc --keepParent "$app" "$work/submission.zip"
xcrun notarytool submit "$work/submission.zip" --keychain-profile "$NOTARY_PROFILE" --wait --output-format json > "$work/notary.json"
test "$(plutil -extract status raw "$work/notary.json")" = Accepted
xcrun stapler staple "$app"
xcrun stapler validate "$app"
spctl --assess --type execute --verbose=2 "$app"
codesign --verify --deep --strict "$app"
zip="$work/ScoreAlong-$version-arm64.zip"
ditto -c -k --sequesterRsrc --keepParent "$app" "$zip"
bash scripts/sign-update.sh "$zip"
printf 'Ready in %s\n' "$work"
