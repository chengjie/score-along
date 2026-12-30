import { yieldAudioWork } from './vocalYield'
import FFT from 'fft.js'
import { tr } from '../i18n'
import { keyFor } from './notation'
import { vocalSeconds, type VocalNote } from './vocalImport'
import type { VocalGrid, VocalMeter } from './vocalQuantize'
export {
  exactVocalSteps,
  quantizeVocalSteps,
  quantizedOffsetSeconds,
  vocalMeters,
  type VocalGrid,
  type VocalMeter,
} from './vocalQuantize'

const clamp = (v: number) => Math.max(0, Math.min(1, v))
const mod = (v: number, n: number) => ((v % n) + n) % n

// Compare the major and minor pitch classes without changing any pitches.
// A repeated tonic and a cadence break ties between related keys.
export function estimateVocalKey(notes: readonly VocalNote[]) {
  return inferKey(notes)
}

function inferKey(notes: readonly VocalNote[], backing?: Float64Array) {
  const unknown = { fifths: 0, minor: false, keyConfidence: 0 }
  const histogram = new Float64Array(12)
  let total = 0
  for (const n of notes) {
    const weight = Math.sqrt(Math.min(2, n.end - n.start)) * (0.4 + 0.6 * clamp(n.confidence ?? 1))
    if (!(weight > 0 && Number.isInteger(n.midi))) continue
    histogram[mod(n.midi, 12)] += weight
    total += weight
  }
  // A few seconds of accompaniment can complete a sparse melody. Cap its
  // entire contribution so that a long recording cannot drown out the singer.
  if (backing) {
    const energy = backing.reduce((sum, v) => sum + v, 0)
    if (energy > 0) {
      for (let i = 0; i < 12; i++) histogram[i] += (4 * backing[i]) / energy
      total += 4
    }
  }
  const distinct = histogram.filter(Boolean).length
  if (distinct < 3 || !total) return unknown
  const candidates = []
  for (const minor of [false, true]) {
    const weights = minor
      ? [1, -1, 0.35, 0.72, -1, 0.38, -1, 0.75, 0.35, -0.6, 0.4, -0.1]
      : [1, -1, 0.4, -1, 0.72, 0.38, -1, 0.75, -1, 0.35, -1, 0.32]
    for (let root = 0; root < 12; root++) {
      let score = 0
      for (let i = 0; i < 12; i++) score += (weights[i] * histogram[(root + i) % 12]) / total
      if (notes.length && notes[0].midi % 12 === root) score += 0.04
      if (notes.length && notes.at(-1)!.midi % 12 === root) score += 0.1
      candidates.push({ score, minor, fifths: keyFor(root + (minor ? 3 : 0)) })
    }
  }
  candidates.sort((a, b) => b.score - a.score)
  const { score, minor, fifths } = candidates[0]
  if (score < 0.3) return unknown
  const margin = score - candidates[1].score
  const keyConfidence =
    clamp((score - 0.25) * 2) * clamp(0.25 + 4 * margin) * (backing ? 0.75 : clamp(notes.length / 6))
  return { fifths, minor, keyConfidence }
}

// Sample a bounded number of windows from the original mix. Alternate channels
// instead of summing opposite-polarity material. Ignore diffuse noise and strong
// overtones of a lower peak before folding into pitch classes.
async function mixChroma(source: AudioBuffer, signal: AbortSignal) {
  const size = 4096
  const stride = Math.max(1, Math.round(source.sampleRate / 11025))
  const bin = source.sampleRate / (stride * size)
  const count = Math.min(96, Math.floor(source.length / (stride * size)))
  if (count < 2) return
  const fft = new FFT(size)
  const frame = new Float32Array(size)
  const window = Float32Array.from(
    { length: size },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size),
  )
  const spectrum = fft.createComplexArray()
  const power = new Float64Array(Math.min(size / 2, Math.ceil(1200 / bin)))
  const histogram = new Float64Array(12)
  let tonal = 0
  let last = performance.now()
  for (let j = 0; j < count; j++) {
    if (performance.now() - last > 10) {
      await yieldAudioWork()
      signal.throwIfAborted()
      last = performance.now()
    }
    const channel = source.getChannelData(j % source.numberOfChannels)
    let k = Math.floor(((j + 0.5) * source.length) / count - (stride * size) / 2)
    for (let i = 0; i < size; i++) {
      let v = 0
      for (let r = 0; r < stride; r++) v += channel[k++]
      frame[i] = (v * window[i]) / stride
    }
    fft.realTransform(spectrum, frame)
    let sum = 0
    for (let i = 1; i < power.length; i++) {
      power[i] = spectrum[2 * i] ** 2 + spectrum[2 * i + 1] ** 2
      sum += power[i]
    }
    if (sum < 1e-5) continue
    const peaks: number[] = []
    for (let i = Math.ceil(80 / bin); i < power.length - 1; i++) {
      const a = power[i - 1],
        b = power[i],
        c = power[i + 1]
      if (b < 0.05 * sum || b <= a || b <= c) continue
      const hz = (i + (0.5 * (c - a)) / (2 * b - a - c)) * bin
      if (peaks.some((f) => Math.abs(hz / f - Math.round(hz / f)) < 0.035)) continue
      peaks.push(hz)
      const pitch = 69 + 12 * Math.log2(hz / 440)
      if (Math.abs(pitch - Math.round(pitch)) < 0.4)
        histogram[Math.round(pitch) % 12] += Math.sqrt(b / sum)
    }
    if (peaks.length) tonal++
  }
  if (tonal >= Math.max(2, count * 0.15) && histogram.filter(Boolean).length >= 3) return histogram
}

type Attack = { time: number; strength: number; color?: number }
export type Rhythm = VocalGrid &
  ReturnType<typeof estimateVocalKey> & {
    confidence: number
    meterConfidence: number
  }

const fps = 100
// Energy growth in bass, full band and transients. Sum channel powers before
// forming a novelty curve so out-of-phase percussion does not cancel in mono.
// Retain only the energy change and low/high balance per 10 ms frame.
async function onsets(source: AudioBuffer, signal: AbortSignal, progress: (fraction: number) => void) {
  const channels = Array.from({ length: source.numberOfChannels }, (_, i) => source.getChannelData(i))
  const hop = source.sampleRate / fps
  const flux = new Float32Array(Math.ceil(source.length / hop))
  const color = new Float32Array(flux.length)
  const low = channels.map(() => 0)
  const alpha = 1 - Math.exp((-2 * Math.PI * 160) / source.sampleRate)
  let bass = 0,
    level = 0,
    highs = 0,
    max = 0
  let last = performance.now()
  for (let f = 0; f < flux.length; f++) {
    if (f % 64 === 0 && performance.now() - last > 10) {
      progress((0.7 * f) / flux.length)
      await yieldAudioWork()
      signal.throwIfAborted()
      last = performance.now()
    }
    const start = Math.round(f * hop)
    const end = Math.min(source.length, Math.round((f + 1) * hop))
    let b = 0,
      v = 0,
      h = 0
    for (let c = 0; c < channels.length; c++) {
      const data = channels[c]
      let l = low[c],
        prev = data[start - 1] ?? 0
      for (let i = start; i < end; i++) {
        const x = data[i]
        l += alpha * (x - l)
        b += l * l
        v += x * x
        h += (x - prev) ** 2
        prev = x
      }
      low[c] = l
    }
    b = Math.sqrt(b)
    v = Math.sqrt(v)
    h = Math.sqrt(h)
    const kick = Math.max(0, b - 1.08 * bass)
    const treble = Math.max(0, h - 1.1 * highs)
    const value = kick + Math.max(0, v - 1.05 * level) + treble
    flux[f] = value
    color[f] = (kick - treble) / (value || 1)
    max = Math.max(max, value)
    level = Math.max(v, level * 0.8)
    bass = Math.max(b, bass * 0.8)
    highs = Math.max(h, highs * 0.8)
  }
  if (!(max > 1e-6)) return []
  const peaks: Attack[] = []
  for (let i = 0; i < flux.length; i++) {
    if (flux[i] < 0.05 * max || flux[i] < flux[i - 1] || flux[i] <= flux[i + 1]) continue
    const prior = peaks.at(-1)
    // An onset straddling two analysis windows should retain its accent.
    const neighbours = (flux[i - 1] ?? 0) + (flux[i + 1] ?? 0)
    const strength = (flux[i] + 0.7 * neighbours) / max
    if (prior && i - prior.time < 6) {
      if (prior.strength >= strength) continue
      peaks.pop()
    }
    peaks.push({ time: i, strength, color: color[i] })
  }
  return peaks
}

// A sparse autocorrelation over onset pairs, up to four slow beats apart.
// Reward recurrent peaks at multiple lags, discount every-other-beat aliases.
function pulse(attacks: Attack[]) {
  const lags = new Float64Array(806)
  for (let i = 0; i < attacks.length; i++) {
    const a = attacks[i]
    for (let j = i + 1; j < attacks.length; j++) {
      const lag = Math.round(attacks[j].time - a.time)
      if (lag >= lags.length) break
      lags[lag] += Math.sqrt(a.strength * attacks[j].strength)
    }
  }
  const correlation = (lag: number) => {
    const k = Math.floor(lag)
    let sum = 0
    for (let i = k - 3; i <= k + 4; i++) sum += lags[i] * (1 - Math.abs(lag - i) / 4)
    return sum
  }
  const candidates: { p: number; score: number }[] = []
  for (let p = 15; p <= 200; p += 0.25) {
    const score =
      correlation(p) +
      0.7 * correlation(2 * p) +
      0.5 * correlation(3 * p) +
      0.35 * correlation(4 * p) -
      0.5 * correlation(p / 2) -
      0.35 * correlation(p / 3)
    if (score > 0) candidates.push({ p, score })
  }
  // An unusually loud syncopation can favour an odd multiple of the pulse.
  // Retain independent runners-up in case the strongest peak fits poorly.
  const families: number[] = []
  for (const { p, score } of candidates.sort((a, b) => b.score - a.score)) {
    if (families.length >= 3 || score < 0.65 * candidates[0].score) break
    let fastest = p
    while (fastest >= 30) fastest /= 2
    if (
      families.every(
        (other) =>
          Math.abs(Math.log2(fastest / other) - Math.round(Math.log2(fastest / other))) > 0.075,
      )
    )
      families.push(fastest)
  }
  return families
}

// Fold attacks around each nearby candidate period. A finer search for long
// recordings avoids accumulating a whole beat of error after a few minutes.
async function fit(attacks: Attack[], guess: number, signal: AbortSignal) {
  const span = attacks.at(-1)!.time - attacks[0].time
  const bins = new Float64Array(24)
  let best = 0,
    period = guess,
    origin = 0
  const step = Math.min(0.1, (0.12 * guess * guess) / Math.max(span, 1))
  let last = performance.now()
  for (let p = Math.max(15, guess - 1); p <= Math.min(200, guess + 1); p += step) {
    if (performance.now() - last > 10) {
      await yieldAudioWork()
      signal.throwIfAborted()
      last = performance.now()
    }
    bins.fill(0)
    for (const a of attacks) bins[Math.round((a.time * 24) / p) % 24] += a.strength
    for (let i = 0; i < 24; i++) {
      const weight =
        bins[i] +
        0.8 * (bins[(i + 23) % 24] + bins[(i + 1) % 24]) +
        0.4 * (bins[(i + 22) % 24] + bins[(i + 2) % 24])
      if (weight > best) {
        best = weight
        period = p
        origin = (i * p) / 24
      }
    }
  }
  // Weighted linear fit of the detected attacks to consecutive grid indices.
  let w = 0,
    x = 0,
    y = 0,
    xx = 0,
    xy = 0
  for (const { time, strength } of attacks) {
    const k = Math.round((time - origin) / period)
    if (Math.abs(time - origin - k * period) > Math.min(6, 0.15 * period)) continue
    w += strength
    x += k * strength
    y += time * strength
    xx += k * k * strength
    xy += k * time * strength
  }
  if (w * xx - x * x > 1e-7) {
    period = (w * xy - x * y) / (w * xx - x * x)
    origin = mod((y - period * x) / w, period)
    // A tiny negative intercept wraps to a whole period. Keep the attack
    // at time zero on beat 0 instead of dropping it as beat -1.
    if (period - origin < 1e-6) origin = 0
  }
  return { period, origin }
}

const patterns: [VocalMeter, number[]][] = [
  ['4/4', [1, 0, 0.25, 0]],
  ['4/4', [1, 0, 0.65, 0]],
  ['3/4', [1, 0, 0]],
  ['2/4', [1, 0]],
  ['6/8', [1, 0, 0, 0.55, 0, 0]],
]

// Compare the energy on the grid with the fraction of pulses actually occupied.
// Looking only at one side favours every subdivision, or only the loudest kicks.
function accents(peaks: Attack[], period: number, origin: number) {
  const size = Math.ceil(peaks.at(-1)!.time / period) + 1
  const sequence = new Float64Array(size)
  const colors = new Float64Array(size)
  const offbeats = new Float64Array(size)
  const tolerance = Math.min(5, 0.15 * period)
  let total = 0
  for (const peak of peaks) {
    const index = (peak.time - origin) / period
    const k = Math.round(index)
    total += peak.strength ** 2
    if (k >= 0 && Math.abs(index - k) * period <= tolerance && peak.strength > sequence[k]) {
      sequence[k] = peak.strength
      colors[k] = peak.color ?? 0
    }
    const j = Math.floor(index)
    if (j >= 0 && Math.abs(index - j - 0.5) * period <= tolerance)
      offbeats[j] = Math.max(offbeats[j], peak.strength)
  }
  const first = sequence.findIndex(Boolean)
  const last = sequence.findLastIndex(Boolean)
  if (first < 0 || last - first < 2) return
  let matched = 0,
    strength = 0,
    half = 0,
    count = 0
  for (let i = first; i <= last; i++) {
    if (sequence[i]) count++
    matched += sequence[i] ** 2
    strength += sequence[i]
    half += offbeats[i] ** 2
  }
  const coverage = count / (last - first + 1)
  // Half-beats contribute less. Discount the alignment expected from a
  // uniformly scattered attack train and keep sparse estimates tentative.
  const chance = (3 * tolerance) / period
  const alignment = clamp(((matched + 0.5 * half) / total - chance) / (1 - chance))
  // Very weak subdivisions can occupy every slot of a double-time grid.
  // Penalise unequal weights mildly, preserving real primary/secondary accents.
  const consistency = clamp(strength ** 2 / (count * matched))
  const confidence =
    Math.sqrt(coverage * alignment) * clamp((count - 1) / 7) * (0.8 + 0.2 * consistency)
  // Compare periodic accent patterns after removing the mean pulse strength.
  let best = 0,
    meter: VocalMeter = '4/4',
    phase = 0
  const stride = period < 29.95 ? 2 : 1
  for (const [name, pattern] of patterns) {
    const compound = name === '6/8'
    if (compound && period > 100.1) continue
    const skip = compound ? 1 : stride
    for (let shift = 0; shift < pattern.length * skip; shift++) {
      let n = 0,
        sx = 0,
        sy = 0,
        xx = 0,
        yy = 0,
        xy = 0
      for (let i = first; i <= last; i++) {
        const x = (i - shift) % skip ? -0.25 : pattern[mod((i - shift) / skip, pattern.length)],
          y = sequence[i]
        n++
        sx += x
        sy += y
        xx += x * x
        yy += y * y
        xy += x * y
      }
      const contrast = n * yy - sy * sy
      if (n < pattern.length * skip * 2 - 1 || contrast <= 1e-7 || contrast < 0.003 * sy * sy) continue
      const score = (n * xy - sx * sy) / Math.sqrt((n * xx - sx * sx) * contrast)
      if (score > best) {
        best = score
        meter = name
        phase = shift
      }
    }
  }
  // The same timbre on every eighth is weak evidence for a slow pulse.
  // Alternating bass and bright attacks distinguish the pulse from a
  // subdivision even when syncopated kicks are louder than some beats.
  const backbeat = stride === 1 ? alternation(sequence, colors, offbeats) : undefined
  if (backbeat && backbeat.confidence >= 0.35 && meter !== '6/8') {
    if (backbeat.four || meter === '4/4') {
      meter = '4/4'
      phase = backbeat.phase
    }
    best = Math.max(best, backbeat.confidence)
  }
  const meterConfidence = clamp(best)
  if (best < 0.32) meter = '4/4'
  const quarter = period * (meter === '6/8' ? 2 : stride)
  const width = quarter * (meter === '6/8' ? 3 : Number(meter[0]))
  const position = mod(origin + (best < 0.32 ? first : phase) * period, width)
  // Avoid rounding away the fractional BPM on a long recording. Treat a
  // tempo as integral only when the drift over the whole track is below 5 ms.
  const tempo = (60 * fps) / quarter
  const span = peaks.at(-1)!.time - peaks[0].time
  const whole = Math.round(tempo)
  const bpm = Math.abs(tempo / whole - 1) * span < 0.5 ? whole : Math.round(tempo * 10000) / 10000
  return {
    score: confidence * (1 + 0.3 * meterConfidence + 0.5 * (backbeat?.confidence ?? 0)),
    grid: {
      meter,
      meterConfidence,
      confidence,
      bpm: Math.max(30, Math.min(200, bpm)),
      downbeat: position < 1 || width - position < 1 ? 0 : Math.round(10 * position) / (10 * fps),
    },
  }
}

// Correlate the observed spectral balance with the two alternating pulse
// classes. Compare the half-beats to disambiguate a four-beat cycle from 2/4.
function alternation(sequence: Float64Array, color: Float64Array, offbeats: Float64Array) {
  const hits = [0, 0, 0, 0],
    strength = [0, 0, 0, 0],
    balance = [0, 0, 0, 0],
    half = [0, 0, 0, 0]
  let count = 0,
    sum = 0,
    squares = 0
  for (let i = 0; i < sequence.length; i++) {
    if (!sequence[i]) continue
    const slot = i % 4
    hits[slot]++
    strength[slot] += sequence[i]
    balance[slot] += color[i]
    half[slot] += offbeats[i]
    sum += color[i]
    squares += color[i] ** 2
    count++
  }
  if (hits.some((n) => n < 2)) return
  const deviation = Math.sqrt(Math.max(0, squares / count - (sum / count) ** 2))
  for (let j = 0; j < 4; j++) {
    // Total strength rewards pulses that recur across more bars.
    balance[j] /= hits[j]
    half[j] /= hits[j]
  }
  const difference = (balance[0] + balance[2] - balance[1] - balance[3]) / 4
  const confidence = clamp(Math.abs(difference) / Math.max(0.15, deviation)) * clamp(count / 16)
  const start = difference >= 0 ? 0 : 1
  const peak = Math.max(...strength)
  const emphasis = (i: number) => balance[i] - balance[(i + 1) % 4] + strength[i] / peak
  const phase = emphasis(start) >= emphasis(start + 2) ? start : start + 2
  const split = Math.max(Math.abs(half[0] - half[2]), Math.abs(half[1] - half[3]))
  const four =
    split > 0.25 * Math.max(0.1, ...half) ||
    Math.abs(strength[start] - strength[start + 2]) > 0.1 * peak
  return { confidence, phase, four }
}

export async function analyzeRhythm(
  source: AudioBuffer,
  notes: readonly VocalNote[],
  signal: AbortSignal,
  progress: (fraction: number) => void = () => {},
): Promise<Rhythm> {
  signal.throwIfAborted()
  if (!(
    source.sampleRate >= fps &&
    source.length > 0 &&
    source.length / source.sampleRate <= vocalSeconds &&
    (source.numberOfChannels === 1 || source.numberOfChannels === 2)
  ))
    throw Error(tr('vocalImport.chooseMonoOrStereoAudioUp'))
  const fallback: Rhythm = {
    ...estimateVocalKey(notes),
    bpm: 80,
    meter: '4/4',
    downbeat: 0,
    confidence: 0,
    meterConfidence: 0,
  }
  const peaks = await onsets(source, signal, progress)
  progress(0.72)
  signal.throwIfAborted()
  if (fallback.keyConfidence < 0.45) {
    const backing = await mixChroma(source, signal)
    if (backing) {
      const supported = inferKey(notes, backing)
      if (supported.keyConfidence > fallback.keyConfidence) Object.assign(fallback, supported)
    }
  }
  progress(0.85)
  signal.throwIfAborted()
  const audio = peaks.length >= 4
  // If there are too few transients, melody attacks can still suggest a tempo.
  // Keep their confidence low for free-time solo singing.
  const events = audio ? peaks : notes.map((n) => ({ time: n.start * fps, strength: 0.5 }))
  // Use the original signal for a consistent beat across melody edits.
  // Syncopated or densely fragmented syllables should not reset its phase.
  const families = events.length >= 4 ? pulse(events) : []
  let result = fallback,
    best = 0
  for (const fastest of families) {
    for (let p = fastest; p <= 201; p *= 2) {
      const { period, origin } = await fit(events, p, signal)
      if (period < 14 || period > 202) continue
      const candidate = accents(events, period, origin)
      if (!candidate || candidate.score <= best) continue
      const { grid } = candidate
      if (grid.confidence > 0.2 && grid.downbeat <= source.length / source.sampleRate) {
        result = { ...fallback, ...grid, confidence: audio ? grid.confidence : grid.confidence * 0.4 }
        best = candidate.score
      }
    }
    if (result.confidence >= 0.55 || !audio) break
  }
  progress(1)
  signal.throwIfAborted()
  return result
}
