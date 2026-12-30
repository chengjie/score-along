import FFT from 'fft.js'
import { PitchDetector } from 'pitchy'
import type { VocalNote } from './vocalImport'
import type { Mix } from './vocalDynamics'

// Measure individual partials without looking at the note being checked.
// The second extraction suppresses stereo backing in the original mix and
// attenuates peaks absent from the separated lead. Never synthesize a pitch
// from a guide note or from neighbouring frames.
type Peak = { hz: number; amplitude: number }
const size = 2048

function analyzer(rate: number, seconds: number) {
  const span = Math.round((rate * seconds) / 2)
  const window = Float32Array.from(
    { length: span * 2 },
    (_, i) => (1 - Math.cos((Math.PI * i) / span)) / span,
  )
  const fft = new FFT(size)
  const input = new Float32Array(size)
  const bins = fft.createComplexArray()
  const last = Math.ceil((4200 * size) / rate)
  const energy = new Float32Array(last + 1)
  const center = new Float32Array(last + 1)
  function power(x: Float32Array, t: number, right?: Float32Array, side = false) {
    const stride = rate === 16000 ? 1 : 4
    const start = Math.round((t * rate * stride) / 100) - span * stride
    if (start < 0 || start + window.length * stride > x.length) return false
    for (let i = 0; i < window.length; i++) {
      const j = start + stride * i
      // Binomial filtering before decimating the 44.1 kHz original.
      const v = (a: Float32Array) =>
        stride === 1 ? a[j] : (a[j] + 3 * (a[j + 1] + a[j + 2]) + a[j + 3]) / 8
      input[i] = window[i] * (right ? (v(x) + (side ? -1 : 1) * v(right)) / 2 : v(x))
    }
    fft.realTransform(bins, input)
    for (let k = 0; k <= last; k++) energy[k] = bins[2 * k] ** 2 + bins[2 * k + 1] ** 2
    return true
  }
  return (x: Float32Array, t: number, right?: Float32Array) => {
    const peaks: Peak[] = []
    if (!power(x, t, right)) return peaks
    if (right) {
      center.set(energy)
      power(x, t, right, true)
      for (let k = 0; k <= last; k++) {
        const mask = center[k] / (center[k] + 4 * energy[k] + 1e-12)
        energy[k] = center[k] * mask ** 2
      }
    }
    let max = 0
    for (const p of energy) max = Math.max(max, p)
    if (!(max > 0.0005 ** 2)) return peaks
    for (let k = Math.ceil((68 * size) / rate); k < last; k++) {
      const m = energy[k],
        l = energy[k - 1],
        r = energy[k + 1]
      if (m <= l || m < r || m < 0.0025 * max) continue
      const offset = (l - r) / (2 * (l + r - 2 * m))
      peaks.push({ hz: ((k + offset) * rate) / size, amplitude: Math.sqrt(m / max) })
    }
    return peaks
  }
}

function nearby(peaks: Peak[], hz: number) {
  let lo = 0,
    hi = peaks.length
  const band = 5 + 0.012 * hz
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (peaks[mid].hz < hz - band) lo = mid + 1
    else hi = mid
  }
  let best: Peak | undefined
  for (; lo < peaks.length && peaks[lo].hz <= hz + band; lo++)
    if (!best || peaks[lo].amplitude > best.amplitude) best = peaks[lo]
  return best
}

// Harmonic summation with a competing-root veto. Seed from the loudest
// partials, including harmonics 2–4 when the fundamental is masked.
function fundamental(peaks: Peak[], tuning: number, pair = false) {
  let best = 0,
    runner = 0,
    pitch = NaN
  for (const peak of peaks) {
    if (peak.amplitude < 0.46) continue
    for (let div = 1; div <= 4; div++) {
      const root = peak.hz / div
      if (root < 78 || root > 1080) continue
      let score = 0,
        hz = 0,
        parts = 0,
        odd = false,
        low = false,
        direct = false
      for (let k = 1; k <= 10 && k * root < 4200; k++) {
        const p = nearby(peaks, k * root)
        if (!p || p.amplitude < 0.075) continue
        const w = p.amplitude / Math.sqrt(k)
        score += w
        hz += (p.hz / k) * w
        parts++
        if (k % 2 && k > 1) odd = true
        if (k <= 2) low = true
        if (k === 1 && p.amplitude >= 0.45) direct = true
      }
      if (pair ? !direct || parts < 2 : !low || !odd || parts < 3) continue
      const midi = 69 + 12 * Math.log2(hz / score / tuning)
      if (score > best) {
        if (Math.abs(midi - pitch) > 0.6) runner = best
        best = score
        pitch = midi
      } else if (Math.abs(midi - pitch) > 0.6) runner = Math.max(runner, score)
    }
  }
  return best > 0.83 && runner < 0.83 * best ? pitch : undefined
}

export function vocalFocus(lead: Float32Array, mix: Mix, a4: number) {
  const brief = analyzer(16000, 0.044)
  const long = analyzer(16000, 0.086)
  const stereo = analyzer(11025, 0.086)
  return (tick: number) => {
    const center = tick * 160
    let power = 0
    for (let k = center - 80; k < center + 80; k++) power += lead[k] ** 2
    if (!(power > 160 * 0.0006 ** 2)) return { silent: true }
    const voice = long(lead, tick)
    const raw = stereo(mix.left, tick, mix.right)
    const focused: Peak[] = []
    for (const p of raw) {
      const v = nearby(voice, p.hz)
      if (v) focused.push({ hz: p.hz, amplitude: Math.sqrt(p.amplitude * v.amplitude) })
    }
    return {
      silent: false,
      short: fundamental(brief(lead, tick), a4),
      pair: fundamental(focused, a4, true),
      long: fundamental(voice, a4),
      mix: fundamental(raw, a4),
      focused: fundamental(focused, a4),
    }
  }
}

// McLeod normalised autocorrelation with three different window lengths.
// All windows must fit inside this note. The centres follow the note's
// attack rather than the analysis grid, so adjacent notes cannot lend a
// strong period to a very short event.
export function periodCheck(lead: Float32Array, tuning: number) {
  const windows = [512, 768, 1024].map((size) => ({
    size,
    detector: PitchDetector.forFloat32Array(size),
  }))
  return (note: VocalNote) => {
    let hit = 0,
      best = 0,
      miss = 0,
      competing = 0
    const offsets: number[] = []
    for (let t = note.start + 0.032; t <= note.end - 0.032; t += 0.01) {
      const j = Math.round(t * 16000)
      const values: number[] = []
      for (const { size, detector } of windows) {
        const [hz, clarity] = detector.findPitch(lead.subarray(j - size / 2, j + size / 2), 16000)
        if (hz > 70 && hz < 1000 && clarity > 0.85)
          values.push(69 + 12 * Math.log2(hz / tuning) - note.midi)
      }
      if (values.length < 2 || Math.max(...values) - Math.min(...values) >= 0.38) {
        hit = miss = 0
        continue
      }
      const d = values.reduce((a, b) => a + b, 0) / values.length
      offsets.push(d)
      hit = Math.abs(d) <= 0.5 ? hit + 1 : 0
      miss = Math.abs(d) > 0.5 ? miss + 1 : 0
      best = Math.max(best, hit)
      competing = Math.max(competing, miss)
    }
    offsets.sort((a, b) => a - b)
    const len = offsets.length
    const bias = Math.abs((offsets[(len - 1) >> 1] + offsets[len >> 1]) / 2)
    const matches = offsets.filter((d) => Math.abs(d) <= 0.5).length
    return {
      opposed: len >= 5 && bias > 0.5 && competing >= 5 && competing > best,
      stable: bias < 0.45 && best >= 5 && best > competing && 2 * matches > len,
    }
  }
}
