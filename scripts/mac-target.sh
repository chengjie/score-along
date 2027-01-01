#!/bin/bash
# Source from the repository root. Keep the existing native ARM output path.
if ! command -v cargo >/dev/null; then
  if command -v rustup >/dev/null; then
    export PATH="$(dirname "$(rustup which cargo)"):$PATH"
  else
    host=$(uname -m)
    if [[ "$host" == arm64 ]]; then host=aarch64; fi
    export PATH="$HOME/.cargo/bin:$HOME/.rustup/toolchains/stable-$host-apple-darwin/bin:$PATH"
  fi
fi

mac_arch=${SCOREALONG_ARCH:-arm64}
case "$mac_arch" in
  arm64) mac_target=aarch64-apple-darwin ;;
  x86_64) mac_target=x86_64-apple-darwin ;;
  *) echo 'SCOREALONG_ARCH must be arm64 or x86_64.' >&2; exit 2 ;;
esac
mac_target_arg="--target=$mac_target"
mac_output="$PWD/src-tauri/target/$mac_target"
if [[ "$mac_arch" == arm64 && "$(uname -m)" == arm64 ]]; then
  mac_target_arg=
  mac_output="$PWD/src-tauri/target"
fi
mac_app="$mac_output/release/bundle/macos/ScoreAlong.app"

check_mac_arch() {
  local actual
  actual=$(lipo -archs "$1")
  if [[ "$actual" != "$mac_arch" ]]; then
    echo "Expected $mac_arch only, got $actual: $1" >&2
    return 1
  fi
}

# The directory contains only the verified ScoreAlong.app. Use the same app as
# the update ZIP, including its signature and any notarization ticket.
create_mac_dmg() (
  check_mac_arch "$1/ScoreAlong.app/Contents/MacOS/score-along" || exit 1
  if [[ -e "$2" || -L "$2" ]]; then
    echo "Refusing to overwrite $2" >&2
    exit 1
  fi
  # Keep the intermediate image outside both the mounted volume and the release assets.
  # Bash 3.2 can unwind function locals before EXIT. Keep these in the subshell.
  dmg_output=$2
  dmg_tmp=$(mktemp -d "${TMPDIR:-/tmp}/scorealong-dmg.XXXXXXXX") || exit 1
  trap 'status=$?; rm -rf "$dmg_tmp"; if (( status != 0 )); then rm -f "$dmg_output"; fi' EXIT
  ln -sh /Applications "$1/Applications" || exit 1
  hdiutil create -quiet -volname ScoreAlong -srcfolder "$1" -fs HFS+ -format UDZO "$dmg_tmp/source.dmg" || exit 1
  hdiutil convert -quiet -format ULMO -o "$2" "$dmg_tmp/source.dmg" || exit 1
  format=$(hdiutil imageinfo -format "$2") || exit 1
  if [[ "$format" != ULMO ]]; then
    echo "Expected ULMO, got $format: $2" >&2
    exit 1
  fi
  hdiutil verify -quiet "$2"
)
