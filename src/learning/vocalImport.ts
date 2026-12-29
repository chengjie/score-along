import { tr } from '../i18n'
import FFT from 'fft.js'
import { PitchDetector } from 'pitchy'
import { label } from '../music'
import type { Step } from './score'

export const vocalRate = 22050
export const vocalSeconds = 600
export type VocalNote = { start: number; end: number; midi: number; confidence?: number }
type Progress = (fraction: number) => void

// A small slice of work per turn keeps cancellation responsive in WKWebView.
// Never send any part of the song to a server or put audio in the score.
function checkpoint(signal: AbortSignal, progress: Progress) {
  let last = performance.now()
  return async (fraction: number) => {
    signal.throwIfAborted()
    if (performance.now() - last < 12 && fraction < 1) return
    progress(fraction)
    await new Promise((resolve) => setTimeout(resolve, 0))
    signal.throwIfAborted()
    last = performance.now()
  }
}
function checkAudio(data: Float32Array) {
  if (!data.length || data.length > vocalSeconds * vocalRate)
    throw Error(tr('vocalImport.chooseANonemptyAudioFileUp'))
}

// Decoders can return two identical channels for mono material. Any real
// stereo difference retains the original phase-sensitive centre extraction.
function dualMono(left: Float32Array, right: Float32Array) {
  if (left === right) return true
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false
  return true
}

// Estimate energy shared by the two channels. Suppress lateral instruments,
// then subtract a local temporal median to attenuate persistent backing even
// in mono. Phase always comes from the input. No synthesis or gap filling.
export async function isolateLead(
  left: Float32Array,
  right: Float32Array | undefined,
  signal: AbortSignal,
  progress: Progress = () => {},
) {
  checkAudio(left)
  if (right && right.length !== left.length)
    throw Error(tr('vocalImport.audioChannelsHaveDifferentLengths'))
  signal.throwIfAborted()
  const stereo = right && !dualMono(left, right)
  const pause = checkpoint(signal, progress)
  const size = 2048,
    hop = size / 2
  const fft = new FFT(size)
  const mid = fft.createComplexArray(),
    side = fft.createComplexArray(),
    inverse = fft.createComplexArray()
  const frame = new Float32Array(size)
  const window = Float32Array.from({ length: size }, (_, i) => Math.sin((Math.PI * i) / size))
  const bands = Float32Array.from({ length: hop + 1 }, (_, k) => {
    const hz = (k * vocalRate) / size
    return Math.min(1, Math.max(0, (hz - 40) / 45), Math.max(0, (7600 - hz) / 2000))
  })
  // In mono, strong upper partials from bright instruments can dominate
  // the pitch tracker. Preserve the whole vocal fundamental range and
  // taper upper partials gradually. A low upper-band share leaves them alone.
  const binHz = vocalRate / size
  const shelf = stereo
    ? undefined
    : Float32Array.from({ length: hop + 1 }, (_, k) =>
        Math.min(1, Math.max(0, (k * binHz - 1200) / 600)),
      )
  function upperShare() {
    let low = 0,
      high = 0
    for (let k = Math.ceil(60 / binHz); k <= Math.floor(6000 / binHz); k++) {
      const power = mid[2 * k] ** 2 + mid[2 * k + 1] ** 2
      if (k * binHz < 1500) low += power
      else high += power
    }
    return high / (high + low + 1e-12)
  }
  function transform(start: number, difference = false) {
    const from = Math.max(0, -start),
      end = Math.min(size, left.length - start)
    frame.fill(0)
    for (let i = from; i < end; i++) {
      const l = left[start + i],
        r = right ? right[start + i] : l
      const v = difference ? (l - r) / 2 : (l + r) / 2
      frame[i] = Number.isFinite(v) ? v * window[i] : 0
    }
    fft.realTransform(difference ? side : mid, frame)
  }
  const stride = hop * 5
  const background: Float32Array[] = []
  for (let i = 0; i < left.length; i += stride) {
    await pause((i / left.length) * 0.1)
    transform(i - hop)
    const magnitudes = new Float32Array(hop + 1)
    for (let k = 0; k <= hop; k++) magnitudes[k] = Math.sqrt(mid[2 * k] ** 2 + mid[2 * k + 1] ** 2)
    background.push(magnitudes)
  }

  const output = new Float32Array(left.length)
  const floor = new Float32Array(hop + 1)
  // A median over ~3 s protects moving vocal harmonics from stationary tones.
  // Don't estimate it from an isolated short clip with just one vowel.
  let previous = -1
  for (let i = -hop; i < left.length; i += hop) {
    if (i % (hop * 8) === 0) await pause(0.1 + (0.9 * i) / left.length)
    const index = Math.min(background.length - 1, Math.round((i + hop) / stride))
    if (index !== previous && background.length >= 7) {
      previous = index
      const from = Math.max(0, index - 6),
        to = Math.min(background.length, index + 7)
      const values = new Float32Array(to - from)
      for (let k = 0; k <= hop; k++) {
        for (let j = from; j < to; j++) values[j - from] = background[j][k]
        values.sort()
        floor[k] = values[values.length >> 1]
      }
    }
    transform(i)
    if (stereo) transform(i, true)
    const share = stereo ? 0 : upperShare()
    const attenuation = 0.65 * Math.min(1, 4 * share)
    const level = 1 - 0.55 * share
    for (let k = 0; k <= hop; k++) {
      const j = 2 * k
      const center = mid[j] ** 2 + mid[j + 1] ** 2
      const lateral = stereo ? side[j] ** 2 + side[j + 1] ** 2 : 0
      const presence = center / (center + 7 * lateral + 1e-12)
      const foreground = Math.max(0.24, 1 - (0.93 * floor[k]) / (Math.sqrt(center) + 1e-9))
      // A softer median mask avoids erasing the same sustained vowel twice.
      const mask = shelf
        ? (0.15 + 0.85 * foreground) * level * (1 - attenuation * shelf[k])
        : foreground
      const gain = presence * mask * bands[k]
      mid[j] *= gain
      mid[j + 1] *= gain
    }
    fft.completeSpectrum(mid)
    fft.inverseTransform(inverse, mid)
    // Squared sine windows at half overlap sum to one.
    for (let k = Math.max(0, -i); k < size && i + k < output.length; k++)
      output[i + k] += inverse[2 * k] * window[k]
  }
  await pause(1)
  return output
}

const framesPerSecond = 50
export async function trackMelody(
  input: Float32Array,
  a4: number,
  signal: AbortSignal,
  progress: Progress = () => {},
) {
  checkAudio(input)
  if (!Number.isFinite(a4) || a4 <= 0) throw Error(tr('vocalImport.invalidReferencePitch'))
  const pause = checkpoint(signal, progress)
  const hop = vocalRate / framesPerSecond,
    size = 2048
  const frames = Math.ceil(input.length / hop)
  const level = new Float32Array(frames)
  let peak = 0
  for (let i = 0; i < frames; i++) {
    if (i % 256 === 0) await pause((i / frames) * 0.08)
    let power = 0
    for (let j = i * hop; j < Math.min(input.length, (i + 1) * hop); j++) power += input[j] ** 2
    const rms = Math.sqrt(power / hop)
    if (!Number.isFinite(rms)) throw Error(tr('vocalImport.invalidAudioData'))
    peak = Math.max(peak, rms)
    level[i] = rms
  }
  const threshold = Math.max(0.0008, peak * 0.022)
  const detector = PitchDetector.forFloat32Array(size)
  const buffer = new Float32Array(size)
  const pitches = new Float32Array(frames).fill(NaN)
  const confidence = new Float32Array(frames)
  for (let i = 0; i < frames; i++) {
    if (i % 16 === 0) await pause(0.08 + (0.92 * i) / frames)
    if (level[i] < threshold) continue
    const start = Math.round((i + 0.5) * hop) - size / 2
    buffer.fill(0)
    buffer.set(
      input.subarray(Math.max(0, start), Math.min(start + size, input.length)),
      Math.max(0, -start),
    )
    const [hz, clarity] = detector.findPitch(buffer, vocalRate)
    if (clarity >= 0.8 && hz >= 60 && hz <= 1300) {
      pitches[i] = 69 + 12 * Math.log2(hz / a4)
      confidence[i] = Math.min(1, clarity)
    }
  }
  await pause(1)
  return segmentPitches(pitches, input.length / vocalRate, {
    confidence,
    silent: (i) => level[i] < threshold,
  })
}

// Import only. A brief pitch dropout inside a sustained sound may belong to
// one written note. Never interpolate samples or reuse this for performance scoring.
export function segmentPitches(
  pitches: Float32Array,
  duration: number,
  options: { fps?: number; confidence?: Float32Array; silent?: (i: number) => boolean } = {},
) {
  const { fps = framesPerSecond, confidence, silent } = options
  const notes: VocalNote[] = []
  const radius = Math.round(0.04 * fps)
  const minFrames = Math.ceil(0.08 * fps)
  let start = 0,
    count = 0,
    sum = 0,
    strength = 0
  let previousEnd = 0
  function finish() {
    if (!count) return
    const midi = Math.round(sum / count)
    const stop = start + count
    const evidence = strength / count
    sum = count = strength = 0
    if (stop - start < minFrames || midi < 0 || midi > 127) return
    const end = Math.min(duration, stop / fps)
    if (end - start / fps < 0.02 - 1e-8) return
    const prior = notes.at(-1)
    let join = prior?.midi === midi && start - previousEnd <= radius
    for (let i = previousEnd; join && i < start; i++) {
      if (silent?.(i)) join = false
    }
    if (prior && join) {
      if (confidence) {
        const supported =
          (prior.confidence ?? 0) * (prior.end - prior.start) + evidence * (end - start / fps)
        prior.confidence = Math.min(1, supported / (end - prior.start))
      }
      prior.end = end
    } else {
      const note: VocalNote = { start: start / fps, end, midi }
      if (confidence) note.confidence = evidence
      notes.push(note)
    }
    previousEnd = stop
  }
  for (let i = 0; i < pitches.length; i++) {
    let pitch = pitches[i]
    if (!Number.isFinite(pitch)) {
      finish()
      continue
    }
    // A centred median rejects octave spikes of up to 40 ms. Shrink at
    // boundaries so genuine leaps and attacks stay at their original times.
    let k = 0
    while (k < radius && Number.isFinite(pitches[i - k - 1]) && Number.isFinite(pitches[i + k + 1])) k++
    if (k) pitch = pitches.slice(i - k, i + k + 1).sort()[k]
    if (count && Math.abs(pitch - sum / count) > 0.78) finish()
    if (!count) start = i
    count++
    sum += pitch
    if (confidence && Number.isFinite(confidence[i])) {
      const weight = Math.min(1, Math.max(0, confidence[i]))
      strength += weight * Math.max(0, 1 - Math.abs(pitch - pitches[i]))
    }
  }
  finish()
  return notes
}

export function validCorrection(notes: VocalNote[], index: number, note: VocalNote, duration: number) {
  return (
    !!notes[index] &&
    Number.isInteger(note.midi) &&
    note.midi >= 0 &&
    note.midi <= 127 &&
    Number.isFinite(note.start) &&
    Number.isFinite(note.end) &&
    note.end - note.start >= 0.02 - 1e-8 &&
    note.start >= (notes[index - 1]?.end ?? 0) &&
    note.end <= (notes[index + 1]?.start ?? duration)
  )
}

// Seconds are authoritative, including the intro, gaps and final silence.
// The chosen BPM sets only the position of barlines in this 4/4 transcription.
export function vocalSteps(notes: VocalNote[], duration: number, bpm: number): Step[] {
  if (!Number.isFinite(bpm) || bpm < 30 || bpm > 200) throw Error(tr('vocalImport.useATempoFrom30To'))
  if (!notes.length || !Number.isFinite(duration) || duration <= 0 || duration > vocalSeconds)
    throw Error(tr('vocalImport.noMelodyToSave'))
  const steps: Step[] = []
  let position = 0
  function append(end: number, midi: number | null) {
    const until = (end * bpm) / 60
    let tieIn = false
    while (until - position > 1e-8) {
      if (steps.length >= 5000) throw Error(tr('vocalImport.theScoreExceeds5000Events'))
      const bar = Math.floor((position + 1e-8) / 4)
      const stop = Math.min(until, (bar + 1) * 4)
      const tieOut = midi !== null && until - stop > 1e-8
      steps.push({
        midi,
        name: midi === null ? '休止' : label(midi),
        start: position,
        length: stop - position,
        bar: String(bar + 1),
        offset: Math.max(0, position - bar * 4),
        beats: 4,
        unit: 1,
        fifths: 0,
        tieIn,
        tieOut,
        slur: '',
      })
      tieIn = tieOut
      position = stop
    }
  }
  notes.forEach((note, i) => {
    if (!validCorrection(notes, i, note, duration))
      throw Error(tr('vocalImport.keepTheStartAndEndWithin'))
    append(note.start, null)
    append(note.end, note.midi)
  })
  append(duration, null)
  return steps
}
