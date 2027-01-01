#!/bin/bash
# Use a fresh synthetic predecessor. Never choose an archive by scanning older builds.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/mac-target.sh
origin="$mac_app"
check_mac_arch "$origin/Contents/MacOS/score-along"
version=$(node -p "require('./package.json').version")
identifier=$(node -p "require('./src-tauri/tauri.conf.json').identifier")
plist="$origin/Contents/Info.plist"
if [[ "$version" == 0.0.0 || "$(plutil -extract CFBundleShortVersionString raw "$plist")" != "$version" ||
      "$(plutil -extract CFBundleIdentifier raw "$plist")" != "$identifier" ]]; then
  echo "Build the current $mac_arch ScoreAlong.app before testing updates." >&2
  exit 1
fi
codesign --verify --deep --strict "$origin"
zip="ScoreAlong-$version-$mac_arch.zip"
SCOREALONG_TEST_RELEASE=$(mktemp -d /private/tmp/score-along-upgrade-XXXXXXXX)
export SCOREALONG_TEST_RELEASE
if [[ -n "${1:-}" ]]; then
  cp "$1/$zip" "$1/$zip.sig" "$SCOREALONG_TEST_RELEASE/"
  /usr/bin/openssl dgst -sha256 -verify src-tauri/update-public.pem \
    -signature "$SCOREALONG_TEST_RELEASE/$zip.sig" "$SCOREALONG_TEST_RELEASE/$zip"
else
  ditto -c -k --sequesterRsrc --keepParent "$origin" "$SCOREALONG_TEST_RELEASE/$zip"
  bash scripts/sign-update.sh "$SCOREALONG_TEST_RELEASE/$zip"
fi
app="$SCOREALONG_TEST_RELEASE/target/ScoreAlong.app"
mkdir "$SCOREALONG_TEST_RELEASE/target"
ditto "$origin" "$app"
plutil -replace CFBundleShortVersionString -string 0.0.0 "$app/Contents/Info.plist"
codesign --force --sign - --entitlements src-tauri/Entitlements.plist "$app"
echo "Testing isolated $mac_arch update from simulated 0.0.0 to $version ($identifier)"
unset CARGO_BUILD_TARGET
cargo test --locked --manifest-path src-tauri/Cargo.toml ${mac_target_arg:+"$mac_target_arg"} update::tests::signed_upgrade -- --ignored --exact
check_mac_arch "$app/Contents/MacOS/score-along"
codesign --verify --deep --strict "$app"
test "$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")" = "$version"
test "$(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist")" = "$identifier"
echo "Verified update in $SCOREALONG_TEST_RELEASE"
