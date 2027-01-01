#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/mac-target.sh
if [[ "${1:-}" == run ]]; then
  check_mac_arch "$mac_app/Contents/MacOS/score-along"
  exec open "$mac_app"
fi
if ! command -v cargo >/dev/null; then
  echo "Rust toolchain missing. Install stable Rust with Cargo." >&2
  exit 1
fi
if [[ "${1:-}" = test ]]; then
  exec cargo test --locked --manifest-path src-tauri/Cargo.toml
fi
if [[ "${1:-}" == build ]]; then
  unset CARGO_BUILD_TARGET
  # Keep local symbols for development and for the dSYM of the release copy.
  export CARGO_PROFILE_RELEASE_STRIP=none
  export CARGO_TARGET_DIR="$PWD/src-tauri/target"
  node scripts/notices.mjs
  # Target selection must precede any trailing Cargo arguments after --.
  ./node_modules/.bin/tauri build ${mac_target_arg:+"$mac_target_arg"} "${@:2}"
  check_mac_arch "$mac_app/Contents/MacOS/score-along"
  source scripts/mac-symbols.sh
  check_mac_symbols "$mac_app/Contents/MacOS/score-along" retained
  exit 0
fi
exec ./node_modules/.bin/tauri "$@"
