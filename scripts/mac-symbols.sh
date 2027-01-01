#!/bin/bash
# Source after mac-target.sh. Only a copy in the release staging area may be stripped.
mac_uuid() {
  local info
  info=$(xcrun dwarfdump --uuid "$1") || return 1
  # Reject empty, multi-architecture and wrong-architecture results.
  awk -v arch="($mac_arch)" '
    NR == 1 && $1 == "UUID:" && $3 == arch && length($2) == 36 && $2 ~ /^[A-Fa-f0-9-]+$/ { id=$2 }
    END { if (NR != 1 || !id) exit 1; print id }
  ' <<< "$info" || { echo "Missing or unexpected $mac_arch UUID: $1" >&2; return 1; }
}

check_mac_symbols() {
  local count
  count=$(xcrun nm -U "$1" | awk '$2 == "t" { n++ } END { print n+0 }') || return 1
  if [[ "$2" == stripped && "$count" != 0 || "$2" == retained && "$count" == 0 ]]; then
    echo "Expected $2 local symbols, found $count local functions in $1" >&2
    return 1
  fi
}

verify_mac_dsym() {
  local saved=$1 uuid=$2
  if [[ -L "$saved" || "$(mac_uuid "$saved")" != "$uuid" ]]; then
    echo "Invalid local dSYM archive: $saved" >&2
    return 1
  fi
  xcrun dwarfdump --verify --quiet "$saved" || return 1
  xcrun dwarfdump --show-sources "$saved" | grep -E '(^|/)src/main\.rs$' >/dev/null || {
    echo "Missing application source information: $saved" >&2
    return 1
  }
}

# Cargo's score-along.dSYM may be a relative symlink into deps/. Archive
# the actual bundle, including the DWARF file and relocation information.
archive_mac_symbols() (
  set -euo pipefail
  umask 077
  local binary=$1 source=$2 root=$3 version=$4 uuid dest
  uuid=$(mac_uuid "$binary")
  source=$(cd "$source" && pwd -P)
  if [[ "$(mac_uuid "$source")" != "$uuid" ]]; then
    echo "dSYM does not match $mac_arch executable $uuid" >&2
    exit 1
  fi
  dest="$root/v$version/$mac_arch/$uuid"
  local saved="$dest/score-along.dSYM"
  if [[ -e "$saved" || -L "$saved" ]]; then
    verify_mac_dsym "$saved" "$uuid"
  else
    mkdir -p "$dest"
    # Verify the copy before making it visible. A failed check must allow retries.
    stage=$(mktemp -d "$dest/.stage.XXXXXXXX")
    trap 'rm -rf "$stage"' EXIT
    ditto "$source" "$stage/score-along.dSYM"
    verify_mac_dsym "$stage/score-along.dSYM" "$uuid"
    mv -n "$stage/score-along.dSYM" "$dest/"
    test ! -e "$stage/score-along.dSYM"
  fi
  echo "Archived symbols: $saved"
)
