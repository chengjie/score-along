// Optional maintainer tool. Normal builds use the checked-in FLAC files, entirely offline.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { PitchDetector } from 'pitchy'
import sources from './sample-sources.json' with { type: 'json' }

const rate = 44100
const detector = PitchDetector.forFloat32Array(8192)
mkdirSync('test-results/cc0', { recursive: true })
mkdirSync('public/samples', { recursive: true })
function read({ repo, ref, path, sha }) {
  const file = 'test-results/cc0/' + sha + '.' + path.split('.').at(-1)
  if (!existsSync(file))
    execFileSync('curl', [
      '-fsSL',
      '--retry',
      '2',
      '--max-time',
      '60',
      'https://raw.githubusercontent.com/' +
        repo +
        '/' +
        ref +
        '/' +
        path.split('/').map(encodeURIComponent).join('/'),
      '-o',
      file,
    ])
  const raw = readFileSync(file)
  if (
    createHash('sha1')
      .update('blob ' + raw.length + '\0')
      .update(raw)
      .digest('hex') !== sha
  )
    throw Error(path)
  const b = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-'],
    { maxBuffer: 32 * 1024 * 1024 },
  )
  return new Float32Array(b.buffer, b.byteOffset, b.length / 4)
}
function writeFlac(file, data) {
  const pcm = Buffer.alloc(data.length * 2)
  data.forEach((x, i) => pcm.writeInt16LE(Math.round(x * 32767), 2 * i))
  // A seekable output lets FFmpeg finalize the frame count and PCM checksum.
  execFileSync(
    'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-y',
      '-f',
      's16le',
      '-ar',
      String(rate),
      '-ac',
      '1',
      '-i',
      'pipe:0',
      '-c:a',
      'flac',
      '-compression_level',
      '12',
      '-metadata_header_padding',
      '0',
      '-fflags',
      '+bitexact',
      file,
    ],
    { input: pcm },
  )
}
function peak(data) {
  let p = 0
  for (const v of data) p = Math.max(p, Math.abs(v))
  return p
}
// Rapidly decaying upper notes can be dominated by mechanical noise in the tail.
// Find the fundamental peak during the first 250 ms within a semitone of the root.
function spectralRoot(data, expected) {
  const count = 11025
  const frame = Float64Array.from(
    { length: count },
    (_, i) => data[i] * (1 - Math.cos((2 * Math.PI * i) / count)),
  )
  function power(hz) {
    const k = 2 * Math.cos((2 * Math.PI * hz) / rate)
    let a = 0,
      b = 0
    for (const value of frame) {
      const next = value + k * b - a
      a = b
      b = next
    }
    return a * a + b * b - k * a * b
  }
  let best = 0,
    root = expected
  for (let f = expected * 0.94; f < expected * 1.06; f += 1) {
    const p = power(f)
    if (p > best) {
      best = p
      root = f
    }
  }
  const lo = power(root - 1),
    hi = power(root + 1)
  return root + (hi - lo) / (2 * (2 * best - lo - hi))
}
function measure(data, midi) {
  const expected = 440 * 2 ** ((midi - 69) / 12)
  const pitches = []
  for (let i = 6000; i < Math.min(rate, data.length - 8192); i += 2048) {
    const [hz, clarity] = detector.findPitch(data.subarray(i, i + 8192), rate)
    if (clarity > 0.77 && Math.abs(12 * Math.log2(hz / expected)) < 0.9) pitches.push(hz)
  }
  pitches.sort((a, b) => a - b)
  const hz =
    pitches.length >= 9 ? pitches[Math.floor(pitches.length / 2)] : spectralRoot(data, expected)
  if (!Number.isFinite(hz) || Math.abs(12 * Math.log2(hz / expected)) > 0.85)
    throw Error('Unstable root ' + midi + ' ' + hz)
  return +hz.toFixed(4)
}
// Blend the tail into a phase-aligned segment immediately preceding the loop start.
function splice(data, hz) {
  const width = 4410,
    end = data.length
  let start = 0,
    best = Infinity
  for (let i = (rate * 0.6) | 0; i < rate * 0.6 + (rate / hz) * 2; i++) {
    let delta = 0
    for (let j = 1; j <= width; j += 3) delta += (data[end - j] - data[i - j]) ** 2
    if (delta < best) {
      best = delta
      start = i
    }
  }
  for (let j = 1; j <= width; j++) {
    const weight = 0.5 + 0.5 * Math.cos((Math.PI * j) / width)
    data[end - j] += weight * (data[start - j] - data[end - j])
  }
  return start
}
// The bowed recordings swell for several seconds. Even out that slow change
// before splicing, retaining the bow attack and short-term fluctuations.
function balanceBow(data) {
  const sum = new Float64Array(data.length + 1)
  for (let i = 0; i < data.length; i++) sum[i + 1] = sum[i] + data[i] * data[i]
  const half = Math.round(0.2 * rate)
  const floor = (sum[data.length] / data.length) * 0.04
  for (let i = 0; i < data.length; i++) {
    const left = Math.max(0, i - half),
      right = Math.min(i + half, data.length)
    const local = (sum[right] - sum[left]) / (right - left)
    data[i] *= Math.max(floor, local) ** -0.38
  }
}
const previews = {}
const bank = sources.map((s) => {
  const { instrument, midi, layer } = s
  const sustain = ['harmonica', 'violin', 'flute'].includes(instrument)
  const raw = read(s)
  const p = peak(raw)
  const onset = Math.max(0, raw.findIndex((x) => Math.abs(x) > 0.025 * p) - 350)
  const data = raw.slice(onset, onset + rate * (sustain ? 2.4 : 4))
  if (data.length < rate * (sustain ? 2.4 : 1)) throw Error('Short sample ' + s.path)
  const hz = measure(data, midi)
  if (instrument === 'violin') balanceBow(data)
  const loop = sustain ? splice(data, hz) : 0
  const rms = Math.sqrt(data.subarray(0, rate / 2).reduce((a, x) => a + x * x, 0) / (rate / 2))
  const gain = Math.min(0.45 / peak(data), 0.085 / rms)
  for (let i = 0; i < data.length; i++)
    data[i] *= gain * Math.min(1, i / 80, loop ? 1 : (data.length - 1 - i) / 8000)
  if (layer === 'normal' && midi === (instrument === 'harmonica' ? 67 : 69)) {
    previews[instrument] = Array.from({ length: 36 }, (_, i) =>
      Math.round(1000 * peak(data.subarray(i * 1300, (i + 1) * 1300))),
    )
  }
  const file = instrument + '-' + midi + '-' + layer + '.flac'
  writeFlac('public/samples/' + file, data)
  console.log(file, hz, Math.round(1200 * Math.log2(hz / 440) - 100 * (midi - 69)), data.length / rate)
  return { instrument, midi, layer, hz, loop, file }
})
writeFileSync('src/sampleIndex.json', JSON.stringify(bank, null, 2) + '\n')
writeFileSync('src/samplePreviews.json', JSON.stringify(previews, null, 2) + '\n')
