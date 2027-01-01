#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
source scripts/mac-target.sh
app="${SCOREALONG_APP:-$mac_app}"
check_mac_arch "$app/Contents/MacOS/score-along"
test -s "$app/Contents/Resources/licenses/ThirdParty.txt"
cmp LICENSE "$app/Contents/Resources/licenses/LICENSE"
cmp licenses/SOURCES.md "$app/Contents/Resources/licenses/SOURCES.md"
codesign --verify --deep --strict --verbose=2 "$app"
plist="$app/Contents/Info.plist"
version=$(plutil -extract CFBundleShortVersionString raw "$plist")
test "$version" = "$(node -p "require('./package.json').version")"
test "$(plutil -extract CFBundleIdentifier raw "$plist")" = "$(node -p "require('./src-tauri/tauri.conf.json').identifier")"
test "$(plutil -extract CFBundleExecutable raw "$plist")" = score-along
icon=$(plutil -extract CFBundleIconFile raw "$plist")
cmp src-tauri/icons/icon.icns "$app/Contents/Resources/${icon%.icns}.icns"
if [[ -n "$(find "$app" -iname '*.onnx*' -print -quit)" ]]; then
  echo "Voice models must be installed separately." >&2
  exit 1
fi
node --input-type=module - "$app" "${1:-}" "$version" <<'JS'
import { execFileSync } from 'node:child_process'
const [app, flag, version] = process.argv.slice(2)
const info = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', app + '/Contents/Info.plist']))
if (info.CFBundleAllowMixedLocalizations !== true)
  throw Error('Native dialogs must follow the macOS language outside the built-in language packs')
for (const language of ['zh-Hans', 'zh-Hant', 'en']) {
  if (!info.CFBundleLocalizations?.includes(language))
    throw Error('Missing macOS localization: ' + language)
}
const voice = flag === '--voice'
const output = execFileSync(
  app + '/Contents/MacOS/score-along',
  voice ? ['--verify-launch', '--verify-vocal'] : ['--verify-launch'],
  { encoding: 'utf8', timeout: voice ? 190000 : 20000 },
)
if (!output.split('\n').includes('SCOREALONG_READY ' + version))
  throw Error('ScoreAlong did not mount with the expected version')
console.log(output)
JS
