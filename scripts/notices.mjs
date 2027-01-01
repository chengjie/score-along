import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
const read = (file) => readFileSync(file, 'utf8')
// Both packages copy licenses/ from the same directory. Include the union so a
// concurrent build for the other architecture cannot swap out its notices.
const output = [
  'ScoreAlong · macOS (arm64, x86_64) · local dependency inventory',
  'See SOURCES.md for adapted modules.',
]
const notices = new Map()
function add(name, text) {
  const key = text.trim().replace(/[ \t]+$/gm, '')
  notices.set(key, [...(notices.get(key) ?? []), name])
}
for (const pkg of [
  '@lucide/vue',
  '@tauri-apps/api',
  'fft.js',
  'fflate',
  'vexflow',
  'pitchy',
  'vue',
  'vue-i18n',
  '@intlify/core-base',
  '@intlify/devtools-types',
  '@intlify/message-compiler',
  '@intlify/shared',
  '@vue/devtools-api',
  '@vue/runtime-dom',
  '@vue/runtime-core',
  '@vue/reactivity',
  '@vue/shared',
]) {
  const path = join('node_modules', pkg)
  const info = JSON.parse(read(join(path, 'package.json')))
  const key = pkg + ' ' + info.version
  output.push(key + ' · ' + info.license)
  if (pkg === 'fft.js')
    add(
      key,
      read(join(path, 'README.md'))
        .split('This software is licensed')
        .at(-1)
        .replace(/^/, 'This software is licensed'),
    )
  else
    for (const file of readdirSync(path).filter((f) => /^LICEN[SC]E/i.test(f)))
      add(key, read(join(path, file)))
}
const meta = JSON.parse(
  execFileSync(
    'cargo',
    [
      'metadata',
      '--locked',
      '--format-version',
      '1',
      '--filter-platform',
      'aarch64-apple-darwin',
      '--filter-platform',
      'x86_64-apple-darwin',
      '--manifest-path',
      'src-tauri/Cargo.toml',
    ],
    { maxBuffer: 20_000_000 },
  ),
)
output.push(
  '\nRust dependencies, including build tools. Source links refer to the exact crate version.',
)
// These published crates omit the upstream notices. Match exact releases
// only, and fall back to manual review if a source or revision changes.
const objc2 = 'https://github.com/madsmtm/objc2'
const frameworkRev = '7b1abfd750a2cacaea71d6a56ecfb83cb7de560b'
const pinned = new Map([
  [
    'alloc-stdlib 0.3.0',
    [
      'https://github.com/dropbox/rust-alloc-no-stdlib',
      '0a81fd6928ea3b33c8cd484aa4575d50ffb98012',
      'LICENSE',
      'alloc-stdlib-LICENSE.txt',
    ],
  ],
  [
    'selectors 0.41.0',
    [
      'https://github.com/servo/stylo',
      '34d25f741765a0bdb894f8271852e633299352d8',
      'selectors/lib.rs',
      'selectors-NOTICE.txt',
      'MPL-2.0.txt',
    ],
  ],
])
for (const [pkg, revision] of [
  ['block2 0.6.2', 'b4167b582b2f75f9a1be75495c41b765344fd03c'],
  ['dispatch2 0.3.1', '8852b424193ca41602281b3d7540d7c8ed51e49a'],
  ['objc2 0.6.5', 'd7d2fa23ceaa5e6096c923b081040e5d81b3b9df'],
  ['objc2-encode 4.1.0', '8d214f5477365ffcbcbb7de058c86ed9a518efb7'],
  ['objc2-exception-helper 0.1.1', '8d214f5477365ffcbcbb7de058c86ed9a518efb7'],
  ...[
    'app-kit',
    'core-foundation',
    'core-graphics',
    'foundation',
    'io-surface',
    'quartz-core',
    'web-kit',
  ].map((name) => ['objc2-' + name + ' 0.3.2', frameworkRev]),
])
  pinned.set(pkg, [objc2, revision, 'LICENSE.md', 'objc2-LICENSE.txt'])
function addUpstreamNotice(pkg, key, path) {
  const link = pinned.get(key)
  const info = join(path, '.cargo_vcs_info.json')
  if (!link || !existsSync(info)) return false
  const [repo, revision, source, ...files] = link
  const { git } = JSON.parse(read(info))
  if (pkg.repository !== repo || git?.sha1 !== revision || git.dirty) return false
  output.push('  Upstream notice: ' + repo + '/blob/' + revision + '/' + source)
  for (const file of files) add(key, read(join('licenses', 'native', file)))
  return true
}
const missing = []
for (const pkg of meta.packages) {
  if (!pkg.source) continue
  const path = dirname(pkg.manifest_path)
  const key = pkg.name + ' ' + pkg.version
  output.push(key + ' · ' + pkg.license + ' · https://crates.io/crates/' + pkg.name + '/' + pkg.version)
  const files = readdirSync(path, { withFileTypes: true }).filter(
    (f) => f.isFile() && /^(licen[cs]e|copying|notice)/i.test(f.name),
  )
  if (!files.length && !addUpstreamNotice(pkg, key, path)) missing.push(key)
  for (const file of files) add(key, read(join(path, file.name)))
}
if (missing.length)
  output.push(
    '\nNo top-level license text in local crate. Review these before redistribution.',
    ...missing,
  )
for (const [text, pkgs] of notices) output.push('\n----', pkgs.join(', '), text)
writeFileSync('licenses/ThirdParty.txt', output.join('\n') + '\n')
console.log(
  'Native dependency inventory:',
  meta.packages.length - 1,
  '· pending notice review:',
  missing.length,
)
