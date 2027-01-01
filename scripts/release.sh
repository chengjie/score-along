#!/bin/bash
# --github prepares local release assets. Only --submit contacts Apple's notary service.
set -euo pipefail
cd "$(dirname "$0")/.."
mode=${1:-}
case "$mode" in
  --check|--verify-packaging|--github|--submit) ;;
  *) echo 'Use --check for offline preflight, --verify-packaging for local tests without update keys, --github to package both Macs or --submit to also notarize.' >&2; exit 2 ;;
esac
node scripts/version.mjs --check
version=$(node -p "require('./package.json').version")
identifier=$(node -p "require('./src-tauri/tauri.conf.json').identifier")
plutil -lint src-tauri/Entitlements.plist
/usr/bin/openssl rsa -pubin -in src-tauri/update-public.pem -noout

# Locally imported weights can also have sidecars.
preflight() {
  local app="$1" plist="$1/Contents/Info.plist" weights
  test "$(plutil -extract CFBundleShortVersionString raw "$plist")" = "$version"
  test "$(plutil -extract CFBundleIdentifier raw "$plist")" = "$identifier"
  test "$(plutil -extract CFBundleExecutable raw "$plist")" = score-along
  check_mac_arch "$app/Contents/MacOS/score-along"
  if [[ -n "$(find "$app" -iname '*.dSYM' -print -quit)" ]]; then
    echo 'Debug symbols must stay outside the application.' >&2
    exit 1
  fi
  codesign --verify --deep --strict "$app"
  cmp licenses/SOURCES.md "$app/Contents/Resources/licenses/SOURCES.md"
  test -s "$app/Contents/Resources/licenses/ThirdParty.txt"
  cmp licenses/ThirdParty.txt "$app/Contents/Resources/licenses/ThirdParty.txt"
  weights=$(find "$app" -iname '*.onnx*' -print)
  if [[ -z "$weights" && -d "$app/Contents/Resources/models" ]]; then
    weights=$(find "$app/Contents/Resources/models" ! -type d ! -name README.md -print)
  fi
  if [[ -n "$weights" ]]; then
    echo 'Refusing to distribute a bundle containing local models. Rebuild from a clean checkout.' >&2
    exit 1
  fi
}

if [[ "$mode" == --check ]]; then
  source scripts/mac-target.sh
  preflight "$mac_app"
  if [[ -n "${SCOREALONG_UPDATE_KEY:-}" || -e .release-keys/update.pem ]]; then
    bash scripts/sign-update.sh --check-key
  else
    echo 'No private key provided. Skipped update key pairing. Signing requires SCOREALONG_UPDATE_KEY.'
  fi
  echo "$mac_arch preflight passed. No upload."
  exit 0
fi

if [[ "$mode" != --verify-packaging ]]; then
  bash scripts/sign-update.sh --check-key
fi
if [[ "$mode" == --submit ]]; then
  xcrun --find notarytool
  xcrun --find stapler
  : "${APPLE_IDENTITY:?Set APPLE_IDENTITY to the Developer ID Application identity}"
  : "${NOTARY_PROFILE:?Set NOTARY_PROFILE to a notarytool keychain profile name}"
  [[ "$APPLE_IDENTITY" == 'Developer ID Application: '* ]] || exit 2
  security find-identity -v -p codesigning | grep -F "\"$APPLE_IDENTITY\""
fi

notarize() {
  local app="$1" dir="$2"
  codesign --force --options runtime --timestamp --sign "$APPLE_IDENTITY" --entitlements src-tauri/Entitlements.plist "$app"
  codesign --verify --deep --strict "$app"
  ditto -c -k --sequesterRsrc --keepParent "$app" "$dir/submission.zip"
  xcrun notarytool submit "$dir/submission.zip" --keychain-profile "$NOTARY_PROFILE" --wait --output-format json > "$dir/notary.json"
  test "$(plutil -extract status raw "$dir/notary.json")" = Accepted
  xcrun stapler staple "$app"
  xcrun stapler validate "$app"
  spctl --assess --type execute --verbose=2 "$app"
}

# Sequential builds share dist/ and licenses/ThirdParty.txt. Package the same
# verified app into both containers before switching to the next target.
base="$PWD/src-tauri/target/release/bundle"
mkdir -p "$base"
work=$(mktemp -d "$base/release-v$version.XXXXXXXX")
assets="$work/pending"
symbols="$PWD/.release-symbols"
if [[ "$mode" == --verify-packaging ]]; then
  assets="$work/test-only"
  symbols="$work/symbols"
fi
mkdir "$assets"
for arch in arm64 x86_64; do
  (
    export SCOREALONG_ARCH="$arch"
    source scripts/mac-target.sh
    source scripts/mac-symbols.sh
    # Emit a packed dSYM before dropping local symbols. Use a single codegen
    # unit for our crate to avoid overlapping optimized Rust address ranges.
    CARGO_PROFILE_RELEASE_DEBUG=1 CARGO_PROFILE_RELEASE_SPLIT_DEBUGINFO=packed \
      ./scripts/mac.sh build --bundles app -- --config profile.release.package.score-along.codegen-units=1
    preflight "$mac_app"
    dir="$work/$arch"
    app="$dir/image/ScoreAlong.app"
    mkdir -p "$dir/image"
    ditto "$mac_app" "$app"
    preflight "$app"
    binary="$app/Contents/MacOS/score-along"
    uuid=$(mac_uuid "$binary")
    archive_mac_symbols "$binary" "$mac_output/release/score-along.dSYM" "$symbols" "$version"
    xcrun strip -S -x "$binary"
    check_mac_symbols "$binary" stripped
    test "$(mac_uuid "$binary")" = "$uuid"
    if [[ "$mode" == --submit ]]; then
      notarize "$app" "$dir"
    else
      codesign --force --options runtime --sign - --entitlements src-tauri/Entitlements.plist "$app"
    fi
    test "$(mac_uuid "$binary")" = "$uuid"
    preflight "$app"
    SCOREALONG_APP="$app" bash scripts/verify-mac.sh
    name="$assets/ScoreAlong-$version-$arch"
    ditto -c -k --sequesterRsrc --keepParent "$app" "$name.zip"
    if [[ "$mode" != --verify-packaging ]]; then
      bash scripts/sign-update.sh "$name.zip"
      bash scripts/verify-update.sh "$assets"
    fi
    create_mac_dmg "$dir/image" "$name.dmg"
  )
done
if [[ "$mode" == --verify-packaging ]]; then
  echo "Local packaging checks passed in $work (test only, no update signatures or upload)."
  exit 0
fi
for arch in arm64 x86_64; do
  for ext in dmg zip zip.sig; do
    test -s "$assets/ScoreAlong-$version-$arch.$ext"
  done
done
(cd "$assets" && shasum -a 256 ScoreAlong-*)
mv "$assets" "$work/github-v$version"
printf 'Six verified release assets in %s/github-v%s (not uploaded)\n' "$work" "$version"
