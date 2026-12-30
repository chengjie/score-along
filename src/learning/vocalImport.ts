import { yieldAudioWork } from './vocalYield'
import { tr } from '../i18n'
import FFT from 'fft.js'
import { PitchDetector } from 'pitchy'
import { label } from '../music'
import type { Step } from './score'
import { articulate, backingFrames, framesPerSecond, levels, type Mix } from './vocalDynamics'
import { centeredHarmonics, guideMelody, type Harmonic } from './vocalHarmonics'

export const vocalRate = 22050
export const vocalSeconds = 600
export type VocalNote = {
  start: number
  end: number
  midi: number
  confidence?: number
  review?: 'backing' | 'boundary' | 'pitch'
  risk?: 'high' | 'check' | 'pass'
  evidence?: { pitch: number; timing: number; voice: number }
  auto?: 'pitch' | 'octave' | 'timing'
}
type Progress = (fraction: number) => void

// A small slice of work per turn keeps cancellation responsive in WKWebView.
// Never send any part of the song to a server or put audio in the score.
function checkpoint(signal: AbortSignal, progress: Progress) {
  let last = performance.now()
  return async (fraction: number) => {
    signal.throwIfAborted()
    if (performance.now() - last < 12 && fraction < 1) return
    progress(fraction)
    await yieldAudioWork()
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
  const steady = new Float32Array(hop + 1)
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
        const trim = Math.floor(values.length / 5)
        const spread = values[values.length - 1 - trim] - values[trim]
        steady[k] = Math.max(0, 1 - (8 * spread) / (floor[k] + 1e-9))
      }
    }
    transform(i)
    if (stereo) transform(i, true)
    const share = stereo ? 0 : upperShare()
    const attenuation = 0.65 * Math.min(1, 4 * share)
    const level = 1 - 0.55 * share
    // A stationary bass can lock the tracker to a subharmonic even when
    // much quieter than the melody. Attenuate it further only while there
    // is substantial *other* foreground energy. Leave a lone sustain alone.
    let power = 0,
      moving = 0
    for (let k = 0; k <= hop; k++) {
      const energy = mid[2 * k] ** 2 + mid[2 * k + 1] ** 2
      power += energy
      moving += Math.max(0, energy - 2 * floor[k] ** 2)
    }
    const contrast = Math.min(1, Math.max(0, 3 * (moving / (power + 1e-9) - 0.15)))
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
      const suppression = contrast * steady[k] * (1 - foreground)
      const gain = presence * mask * bands[k] * (1 - 1.25 * suppression)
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

export async function trackMelody(
  input: Float32Array,
  a4: number,
  signal: AbortSignal,
  progress: Progress = () => {},
  mode: 'mix' | 'dry' = 'dry',
  original?: Mix,
) {
  checkAudio(input)
  if (!Number.isFinite(a4) || a4 <= 0) throw Error(tr('vocalImport.invalidReferencePitch'))
  signal.throwIfAborted()
  const pause = checkpoint(signal, progress)
  const hop = vocalRate / framesPerSecond,
    size = 2048
  const level = levels(input, vocalRate)
  const frames = level.length
  let peak = 0
  for (const rms of level) {
    if (!Number.isFinite(rms)) throw Error(tr('vocalImport.invalidAudioData'))
    peak = Math.max(peak, rms)
  }
  await pause(0.04)
  const mix = mode === 'mix' && original ? levels(original.left, vocalRate, original.right) : undefined
  const backing = mix && backingFrames(level, mix, false)
  const analyze =
    mix && original?.right && !dualMono(original.left, original.right)
      ? centeredHarmonics(original, vocalRate, a4)
      : undefined
  const harmonics: (Harmonic | undefined)[] = []
  const threshold = Math.max(0.00035, peak * 0.001)
  const silent = new Uint8Array(frames)
  const detector = PitchDetector.forFloat32Array(size)
  const buffer = new Float32Array(size)
  const pitches = new Float32Array(frames).fill(NaN)
  const confidence = new Float32Array(frames)
  for (let i = 0; i < frames; i++) {
    if (i % 16 === 0) await pause(0.08 + (0.92 * i) / frames)
    // A loud passage elsewhere must not erase a quiet phrase. Use the
    // median over +/- 100 ms so a single drum transient cannot close the gate.
    const local = level.slice(Math.max(0, i - 5), i + 6).sort()
    if (mix?.[i] === 0 || level[i] < Math.max(threshold, local[local.length >> 1] * 0.022)) {
      silent[i] = 1
      continue
    }
    if (analyze) harmonics[i] = analyze(i)
    if (backing?.[i]) {
      silent[i] = 1
      continue
    }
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
  const filter = analyze && guideMelody(harmonics, pitches, confidence, silent)
  await pause(1)
  const notes = segmentPitches(pitches, input.length / vocalRate, {
    confidence,
    silent: (i) => !!silent[i],
    mixed: mode === 'mix',
  })
  const result = articulate(notes, level)
  return filter ? filter(result) : result
}

// A continuous glide connecting stable pitches is a single transition.
// Keep a real intermediate landing (or a dropout) as its own boundary.
function glides(raw: Float32Array, smooth: Float32Array, fps: number) {
  const anchor = Math.ceil(0.06 * fps)
  const stable = (i: number, dir: number) => {
    for (let k = 1; k < anchor; k++) {
      const v = raw[i + dir * k]
      if (!Number.isFinite(v) || Math.abs(v - raw[i]) > 0.22) return false
    }
    return true
  }
  for (let start = 0; start + 1 < raw.length; start++) {
    const dir = Math.sign(raw[start + 1] - raw[start])
    let end = start
    while (end + 1 < raw.length) {
      const step = (raw[end + 1] - raw[end]) * dir
      if (!(step >= 4 / fps && step <= 0.8)) break
      end++
    }
    const span = Math.abs(raw[end] - raw[start])
    if (
      end - start >= 0.06 * fps &&
      end - start <= 0.3 * fps &&
      span >= 1.5 &&
      span <= 5 &&
      stable(start, -1) &&
      stable(end, 1)
    ) {
      for (let i = start - anchor + 1; i <= end + anchor - 1; i++) {
        smooth[i] = Math.abs(raw[i] - raw[start]) < span / 2 ? raw[start] : raw[end]
      }
    }
    start = end
  }
}

// Limit smoothing to observed frames. A centred median rejects octave spikes
// up to 40 ms. A second, wider average follows gradual vibrato, stopping at
// discontinuities so even a single semitone step keeps its original attack.
function contour(pitches: Float32Array, fps: number, mixed: boolean) {
  const median = pitches.slice()
  const radius = Math.round(0.04 * fps)
  for (let i = 0; i < pitches.length; i++) {
    if (!Number.isFinite(pitches[i])) continue
    let k = 0
    while (k < radius && Number.isFinite(pitches[i - k - 1]) && Number.isFinite(pitches[i + k + 1])) k++
    if (k) median[i] = pitches.slice(i - k, i + k + 1).sort()[k]
  }
  const smooth = median.slice()
  const reach = Math.round(0.09 * fps)
  for (let i = 0; i < median.length; i++) {
    if (!Number.isFinite(median[i])) continue
    let sum = median[i],
      count = 1
    for (const dir of [-1, 1]) {
      for (let j = i + dir; Math.abs(j - i) <= reach; j += dir) {
        if (!Number.isFinite(median[j]) || Math.abs(median[j] - median[j - dir]) > 0.72) break
        sum += median[j]
        count++
      }
    }
    smooth[i] = sum / count
  }
  glides(median, smooth, fps)
  // Only fold a short octave excursion bracketed by the same pitch in a
  // mixture. Keep longer jumps and any change spanning a gap or a rest.
  if (mixed) {
    for (let i = 1; i < smooth.length; i++) {
      const delta = smooth[i] - smooth[i - 1]
      if (!(Math.abs(Math.abs(delta) - 12) < 0.5)) continue
      let j = i + 1
      while (j < smooth.length && Math.abs(smooth[j] - smooth[i]) < 0.5) j++
      if (
        j - i <= 0.08 * fps &&
        Math.abs(smooth[j] - smooth[i - 1]) < 0.4 &&
        Math.abs(smooth[i - 2] - smooth[i - 1]) < 0.4 &&
        Math.abs(smooth[j + 1] - smooth[j]) < 0.4
      ) {
        for (let k = i; k < j; k++) smooth[k] -= Math.sign(delta) * 12
      }
    }
  }
  return smooth
}

// Import only. A brief pitch dropout inside a sustained sound may belong to
// one written note. Never interpolate samples or reuse this for performance scoring.
export function segmentPitches(
  pitches: Float32Array,
  duration: number,
  options: {
    fps?: number
    confidence?: Float32Array
    silent?: (i: number) => boolean
    mixed?: boolean
  } = {},
) {
  const { fps = framesPerSecond, confidence, silent } = options
  const notes: VocalNote[] = []
  const smoothed = contour(pitches, fps, !!options.mixed)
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
    // Keep a 60 ms attack only when the detector has reliable direct
    // evidence. Missing frames and corrected octave errors supply none.
    const short = stop - start >= Math.ceil(0.06 * fps) && evidence >= 0.8
    if ((!short && stop - start < minFrames) || midi < 0 || midi > 127) return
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
    const pitch = smoothed[i]
    if (!Number.isFinite(pitch)) {
      finish()
      continue
    }
    if (count && Math.abs(pitch - sum / count) > 0.78) finish()
    if (!count) start = i
    count++
    sum += pitch
    if (confidence && Number.isFinite(confidence[i])) {
      const weight = Math.min(1, Math.max(0, confidence[i]))
      // Small natural pitch variation is compatible with the smoothed note.
      strength += weight * Math.min(1, Math.max(0, 1.25 - Math.abs(pitch - pitches[i])))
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
