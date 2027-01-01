// Check the publishable source tree. No access to ignored credentials, recordings or weights.
import { execFileSync } from 'node:child_process'
import { createHash, createPublicKey } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
  encoding: 'utf8',
})
  .split('\0')
  .filter(Boolean)
assert(files.length, 'Run this check in the Git checkout.')
const read = (file) => readFileSync(file, 'utf8')
const json = (file) => JSON.parse(read(file))
const samples = json('src/sampleIndex.json')
const sources = json('scripts/sample-sources.json')
const paths = new Set(samples.map((s) => 'public/samples/' + s.file))
assert.equal(paths.size, samples.length)
assert.equal(paths.size, sources.length)
for (const s of sources) {
  assert.match(s.sha, /^[a-f0-9]{40}$/)
  assert.match(s.ref, /^[a-f0-9]{40}$/)
  assert(paths.has('public/samples/' + [s.instrument, s.midi, s.layer].join('-') + '.flac'))
}
assert.deepEqual(new Set(files.filter((f) => f.startsWith('public/samples/'))), paths)
assert.equal(createPublicKey(read('src-tauri/update-public.pem')).asymmetricKeyType, 'rsa')
assert.match(read('src-tauri/update-public.pem'), /^-----BEGIN PUBLIC KEY-----/)
assert.equal(json('package.json').license, 'MIT')
assert.equal(json('package-lock.json').packages[''].license, 'MIT')
assert.match(read('src-tauri/Cargo.toml'), /^license = "MIT"$/m)
for (const file of [
  'LICENSE',
  'licenses/SOURCES.md',
  'src-tauri/models/README.md',
  'src-tauri/update-public.pem',
]) {
  assert(files.includes(file), 'Missing ' + file)
}
// Only the reviewed Ode to Joy clips may ship. See website/README.md for provenance.
const siteVideos = new Map([
  ['website/assets/ode.mp4', '51f8f7bb686ee427fe4136c5cf14ef78e664c8b64db8d2e59b5567dece45c9d8'],
  [
    'website/assets/walkthrough.mp4',
    '18625ae9410f99389dd9fada9b882e291b90ddd4c5dc52e559c030380b59deae',
  ],
])
const forbidden = [
  /(?:^|\/)(?:\.release-keys|\.release-symbols|[^/]+\.dSYM|\.ssh|\.aws|node_modules|test-results|dist|target|\.npmrc|\.env(?:\..*)?)(?:\/|$)/i,
  /\.(?:key|p12|p8|pfx|pem|mobileprovision|onnx|db|sqlite3?|msvault|app|dmg|zip|sig|aiff|wav|mp3|flac|m4a|ogg|mid|midi|musicxml|mxl|heic)(?:\.|$)/i,
  /^src-tauri\/models\//,
]
for (const file of files) {
  const stat = lstatSync(file)
  assert(stat.isFile() && stat.size < 10 * 1024 * 1024, 'Check file type and size: ' + file)
  if (paths.has(file)) {
    const data = readFileSync(file)
    assert.equal(data.toString('latin1', 0, 4), 'fLaC', file)
    // The first metadata block must be a 34-byte STREAMINFO block.
    assert.equal(data[4] & 0x7f, 0, file)
    assert.equal(data.readUIntBE(5, 3), 34, file)
    continue
  }
  if (!['src-tauri/models/README.md', 'src-tauri/update-public.pem', '.env.example'].includes(file))
    assert(!forbidden.some((rule) => rule.test(file)), 'Check private or generated file: ' + file)
  if (siteVideos.has(file)) {
    assert.equal(
      createHash('sha256').update(readFileSync(file)).digest('hex'),
      siteVideos.get(file),
      file,
    )
    continue
  }
  if (/\.(?:png|icns|webp|jpg)$/i.test(file)) continue
  const text = read(file)
  assert(!text.includes('\0'), 'Review unexpected binary: ' + file)
  assert(
    !/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{30,}|\/Users\/[^/\s]+\//.test(
      text,
    ),
    'Review potential local path or secret: ' + file,
  )
}
console.log('Checked', files.length, 'source files including', paths.size, 'sample recordings')
