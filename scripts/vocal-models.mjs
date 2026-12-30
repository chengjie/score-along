// Local preparation only. No network and no execution of the source application.
import { createHash } from 'node:crypto'
import { readFileSync, existsSync, mkdirSync, writeFileSync, renameSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { execFileSync } from 'node:child_process'
const archiveHash = 'f872412c707369db80894ac26f18e27f73c584d41e24a5021b88be994679e64f'
const hash = (data) => createHash('sha256').update(data).digest('hex')
const manifest = JSON.parse(readFileSync('src-tauri/vocal-models.json', 'utf8'))
const [mode, source, tiny, output] = process.argv.slice(2)
if (!['--verify', '--import', '--check'].includes(mode))
  throw Error(
    'Use --verify [directory], --check, or --import OnKey_0.3.6_arm64.app.tar.gz crepe-tiny.onnx [directory]',
  )
const importing = mode === '--import'
const dir = (importing ? output : source) || 'src-tauri/models'
if (importing && (!tiny || !source || hash(readFileSync(source)) !== archiveHash))
  throw Error('需要经校验的 OnKey 0.3.6 arm64 归档和 tiny 权重')
let count = 0
const pending = []
for (const [name, meta] of Object.entries(manifest)) {
  const path = join(dir, name)
  if (!importing && !existsSync(path) && mode === '--check') continue
  const bytes = importing
    ? name === 'crepe-tiny.onnx'
      ? readFileSync(tiny)
      : execFileSync('/usr/bin/tar', ['-xOf', source, 'OnKey.app/Contents/Resources/models/' + name], {
          maxBuffer: meta.bytes + 4096,
        })
    : readFileSync(path)
  if (bytes.length !== meta.bytes || hash(bytes) !== meta.sha256) throw Error('模型校验未通过 ' + name)
  if (importing) pending.push([path, bytes])
  count++
}
for (const [path, bytes] of pending) {
  mkdirSync(dirname(path), { recursive: true })
  const temp = path + '.part-' + process.pid
  writeFileSync(temp, bytes, { flag: 'wx' })
  renameSync(temp, path)
}
console.log('Verified local voice model files', count, '/', Object.keys(manifest).length)
