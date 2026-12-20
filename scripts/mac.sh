#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Some Macs have the stable toolchain but no rustup shim on the login PATH.
if ! command -v cargo >/dev/null; then
  arch=$(uname -m)
  if [[ "$arch" = arm64 ]]; then arch=aarch64; fi
  export PATH="$HOME/.cargo/bin:$HOME/.rustup/toolchains/stable-$arch-apple-darwin/bin:$PATH"
fi
if ! command -v cargo >/dev/null; then
  echo "Rust toolchain missing. Install stable Rust with Cargo." >&2
  exit 1
fi
if [[ "${1:-}" = test ]]; then
  exec cargo test --locked --manifest-path src-tauri/Cargo.toml
fi
if [[ "${1:-}" = build ]]; then node scripts/vocal-models.mjs --check; node scripts/notices.mjs; fi
exec ./node_modules/.bin/tauri "$@"
