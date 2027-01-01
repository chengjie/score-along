import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

// Each mock image contains just its format. A failed conversion can still leave an output file.
const run = `
set -euo pipefail
source "$1"
lipo() { cat "$2"; }
hdiutil() {
  local image=\${!#}
  case "$1" in
    create)
      [[ "$*" == *"-format UDZO "* && -L image/Applications ]] || return 1
      printf UDZO > "$image"
      [[ "$failure" != create ]] ;;
    convert)
      [[ "$*" == *"-format ULMO "* && "$(cat "$image")" == UDZO ]] || return 1
      while [[ "$1" != -o ]]; do shift; done
      printf ULMO > "$2"
      [[ "$failure" != convert ]] ;;
    imageinfo)
      if [[ "$failure" == format ]]; then echo UDZO; else cat "$image"; fi ;;
    verify)
      [[ "$failure" != verify && "$(cat "$image")" == ULMO ]] ;;
    *) return 1 ;;
  esac
}
create_mac_dmg image assets/test.dmg
`

test(
  'DMG conversion verifies ULMO and cleans up partial images',
  { skip: process.platform !== 'darwin' },
  (t) => {
    const root = mkdtempSync(join(tmpdir(), 'scorealong dmg-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    for (const failure of ['none', 'create', 'convert', 'format', 'verify', 'existing']) {
      const cwd = join(root, failure)
      const bin = join(cwd, 'image/ScoreAlong.app/Contents/MacOS')
      const assets = join(cwd, 'assets')
      const output = join(assets, 'test.dmg')
      mkdirSync(bin, { recursive: true })
      mkdirSync(assets)
      writeFileSync(join(bin, 'score-along'), 'arm64')
      if (failure === 'existing') writeFileSync(output, 'original')
      const result = spawnSync(
        '/bin/bash',
        ['-c', run, 'test', join(import.meta.dirname, 'mac-target.sh')],
        {
          cwd,
          env: { ...process.env, SCOREALONG_ARCH: 'arm64', TMPDIR: cwd, failure },
          encoding: 'utf8',
        },
      )
      assert.equal(result.status === 0, failure === 'none', failure + ' ' + result.stderr)
      assert.deepEqual(readdirSync(cwd).sort(), ['assets', 'image'])
      const expected = failure === 'none' ? 'ULMO' : failure === 'existing' ? 'original' : null
      assert.deepEqual(readdirSync(assets), expected ? ['test.dmg'] : [])
      if (expected) assert.equal(readFileSync(output, 'utf8'), expected)
    }
  },
)
