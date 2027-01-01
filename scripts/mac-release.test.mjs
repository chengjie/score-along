import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { generateKeyPairSync, verify } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const mac = { skip: process.platform !== 'darwin' }
test('Mac packaging defaults to ARM and selects a separate Intel bundle', mac, () => {
  const target = (arch) =>
    execFileSync(
      'bash',
      ['-c', 'source scripts/mac-target.sh && echo "$mac_arch $mac_target $mac_app"'],
      {
        env: { ...process.env, SCOREALONG_ARCH: arch },
        encoding: 'utf8',
        stdio: 'pipe',
      },
    ).trim()
  assert.match(target(''), /^arm64 aarch64-apple-darwin /)
  assert.ok(
    target('x86_64').endsWith('/target/x86_64-apple-darwin/release/bundle/macos/ScoreAlong.app'),
  )
  assert.throws(() => target('universal'), /arm64 or x86_64/)
})

test(
  'update signer checks the version and thin Mach-O architecture before signing each ZIP',
  mac,
  (t) => {
    // Only synthetic executables and a throwaway key. Never access a real release key.
    const cwd = mkdtempSync(join(tmpdir(), 'scorealong-sign-'))
    t.after(() => rmSync(cwd, { recursive: true, force: true }))
    for (const path of ['scripts', 'src-tauri', 'ScoreAlong.app/Contents/MacOS'])
      mkdirSync(join(cwd, path), { recursive: true })
    for (const script of ['mac-target.sh', 'sign-update.sh'])
      copyFileSync(join(import.meta.dirname, script), join(cwd, 'scripts', script))
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 3072 })
    const key = join(cwd, 'test.pem')
    writeFileSync(key, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
    writeFileSync(
      join(cwd, 'src-tauri/update-public.pem'),
      publicKey.export({ type: 'spki', format: 'pem' }),
    )
    const env = { ...process.env, SCOREALONG_UPDATE_KEY: key }
    writeFileSync(join(cwd, 'main.c'), 'int main(void) { return 0; }')
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ version: '1.0.9' }))
    function sign(arch, actual, version = '1.0.9') {
      const zip = 'ScoreAlong-1.0.9-' + arch + '.zip'
      const info = { CFBundleShortVersionString: version }
      writeFileSync(join(cwd, 'ScoreAlong.app/Contents/Info.plist'), JSON.stringify(info))
      execFileSync(
        'clang',
        [
          ...actual.flatMap((a) => ['-arch', a]),
          'main.c',
          '-o',
          'ScoreAlong.app/Contents/MacOS/score-along',
        ],
        { cwd },
      )
      execFileSync('ditto', ['-c', '-k', '--keepParent', 'ScoreAlong.app', zip], { cwd })
      const result = spawnSync('bash', ['scripts/sign-update.sh', zip], { cwd, env, encoding: 'utf8' })
      const path = join(cwd, zip)
      if (actual.length !== 1 || arch !== actual[0] || version !== '1.0.9') {
        assert.notEqual(result.status, 0)
        assert.equal(existsSync(path + '.sig'), false)
      } else {
        assert.equal(result.status, 0, result.stderr)
        assert.ok(verify('sha256', readFileSync(path), publicKey, readFileSync(path + '.sig')))
      }
    }
    sign('x86_64', ['arm64'])
    sign('arm64', ['x86_64'])
    sign('arm64', ['arm64', 'x86_64'])
    sign('arm64', ['arm64'], '1.0.8')
    sign('arm64', ['arm64'])
    sign('x86_64', ['x86_64'])
  },
)

test('Mac symbols match the executable and survive Cargo cache replacement', mac, (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'scorealong-symbols-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  mkdirSync(join(cwd, 'src'))
  writeFileSync(join(cwd, 'src/main.rs'), 'fn main() { println!("local symbol test"); }\n')
  const setup = `
    set -euo pipefail
    source "$1/mac-target.sh"
    source "$1/mac-symbols.sh"
    cd "$2"
  `
  const run = (script, arch = process.arch === 'arm64' ? 'arm64' : 'x86_64') =>
    execFileSync('bash', ['-c', setup + script, 'test', import.meta.dirname, cwd], {
      encoding: 'utf8',
      stdio: 'pipe',
      env: { ...process.env, SCOREALONG_ARCH: arch },
    }).trim()

  run(`
    rustc -C debuginfo=1 -C split-debuginfo=packed src/main.rs -o original
    ln -s original.dSYM cargo.dSYM
    check_mac_symbols original retained
    xcrun strip -S -x -o release original
    check_mac_symbols release stripped
    check_mac_symbols original retained
  `)
  const uuid = run('mac_uuid original')
  assert.equal(run('mac_uuid release'), uuid)
  const saved = 'symbols/v1.0.9/' + run('echo "$mac_arch"') + '/' + uuid + '/score-along.dSYM'
  // A Mach-O with the right UUID but no DWARF lines must not poison the archive.
  run(
    'mkdir -p empty.dSYM/Contents/Resources/DWARF && cp release empty.dSYM/Contents/Resources/DWARF/release',
  )
  assert.throws(
    () => run('archive_mac_symbols original empty.dSYM symbols 1.0.9'),
    /Missing application source/,
  )
  assert.equal(existsSync(join(cwd, saved)), false)
  run('archive_mac_symbols original cargo.dSYM symbols 1.0.9')
  run('archive_mac_symbols original cargo.dSYM symbols 1.0.9')
  assert.equal(run('mac_uuid ' + saved), uuid)
  const other = process.arch === 'arm64' ? 'x86_64' : 'arm64'
  assert.throws(() => run('mac_uuid original', other), /unexpected/)
  assert.throws(() => run('check_mac_symbols original stripped'), /Expected stripped/)
  assert.throws(() => run('check_mac_symbols release retained'), /Expected retained/)
  writeFileSync(join(cwd, 'src/main.rs'), 'fn main() { println!("different build"); }\n')
  run('rustc -C debuginfo=1 -C split-debuginfo=packed src/main.rs -o rebuilt')
  assert.throws(() => run('archive_mac_symbols rebuilt cargo.dSYM symbols 1.0.9'), /does not match/)
  run('archive_mac_symbols rebuilt rebuilt.dSYM symbols 1.0.9')
  rmSync(join(cwd, 'original.dSYM'), { recursive: true })
  assert.equal(run('mac_uuid ' + saved), uuid)
  const next = run('mac_uuid rebuilt')
  assert.notEqual(next, uuid)
  assert.equal(run('mac_uuid ' + saved.replace(uuid, next)), next)
})
