import { readFileSync, writeFileSync } from 'node:fs'
const old = JSON.parse(readFileSync('package.json', 'utf8')).version
const check = process.argv[2] === '--check'
const next = check ? old : process.argv[2]
if (
  !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(next) ||
  next.split('.').some((part) => Number(part) > 0xffffffff)
)
  throw Error('Expected x.y.z or --check')
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
if (lock.version !== old || lock.packages[''].version !== old)
  throw Error('Version mismatch in package-lock.json')
const version = (v) => '"version": "' + v + '"'
const crate = (v) => 'name = "score-along"\nversion = "' + v + '"'
const lockRoot = (v) => '"": {\n      "name": "score-along",\n      ' + version(v)
// Target only the application. Dependency constraints can contain the same number.
const replacements = {
  'package.json': [[version(old), version(next)]],
  'package-lock.json': [
    [version(old), version(next)],
    [lockRoot(old), lockRoot(next)],
  ],
  'src-tauri/Cargo.toml': [[crate(old), crate(next)]],
  'src-tauri/Cargo.lock': [[crate(old), crate(next)]],
  'src-tauri/tauri.conf.json': [[version(old), version(next)]],
}
const updates = Object.entries(replacements).map(([file, fields]) => {
  let text = readFileSync(file, 'utf8')
  for (const [before, after] of fields) {
    if (!text.includes(before)) throw Error('Version mismatch in ' + file)
    text = text.replace(before, after)
  }
  return [file, text]
})
if (check) console.log('Version verified:', old)
else for (const [file, text] of updates) writeFileSync(file, text)
