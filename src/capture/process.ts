import { tr } from '../i18n'
import { PitchDetector } from 'pitchy'
import { pitchError } from '../music'

export type Take = { rate: number; hz: number; loop: number; pcm: Int16Array }
export type Report = {
  noise: number
  peak: number
  contrast?: number
  cents?: number
  spread?: number
  seconds: number
  error?: string
  take?: Take
  region?: { start: number; end: number }
}
export const quiet = 0.7
export const minContrast = 12
export const length = 4
const size = 4096,
  required = 30
const hop = (rate: number) => Math.round(0.04 * rate)
export const minimumFrames = (rate: number) =>
  Math.round(quiet * rate) + (required - 1) * hop(rate) + size
export const db = (x: number) => Math.round(20 * Math.log10(Math.max(0.00001, x)))
export function rms(data: Float32Array) {
  let sum = 0
  for (const x of data) sum += x * x
  return Math.sqrt(sum / data.length)
}
// Ignore startup and the last 40 ms before the cue. Short windows keep a
// key click, breath or early onset from dominating the room measurement.
export function roomLevel(data: Float32Array, rate: number) {
  const step = Math.round(rate * 0.02)
  const stop = Math.round(rate * (quiet - 0.04))
  const windows: number[] = []
  for (let i = Math.round(0.1 * rate); i + step <= stop; i += step)
    windows.push(rms(data.subarray(i, i + step)))
  windows.sort((a, b) => a - b)
  return windows[Math.floor(windows.length / 3)] ?? 0
}
function median(a: number[]) {
  return [...a].sort((x, y) => x - y)[a.length >> 1]
}
export function tracePeaks(data: Float32Array | Int16Array, count = 80) {
  const bars = Array<number>(count).fill(0)
  for (let i = 0; i < data.length; i++) {
    const k = Math.floor((i * count) / data.length)
    bars[k] = Math.max(bars[k], Math.abs(data[i]))
  }
  const max = Math.max(...bars, 1e-6)
  return bars.map((v) => Math.max(1, Math.round((28 * v) / max)))
}
// Find a phase match for the last 80 ms just before the loop starts.
// Only the processed, single-note portion is quantized for saving.
export function prepare(
  data: Float32Array,
  rate: number,
  hz: number,
  start: number,
  end: number,
  stable: number,
  manualLoop?: number,
): Take {
  const clip = data.slice(start, end)
  const last = clip.length
  const fade = Math.round(0.08 * rate)
  const anchor =
    manualLoop === undefined
      ? Math.max(stable - start + fade, Math.round(0.32 * rate))
      : manualLoop - start
  let loop = anchor,
    best = Infinity
  for (
    let i = anchor;
    i < Math.min(last - 0.5 * rate + 1, anchor + (manualLoop === undefined ? (2 * rate) / hz : 1));
    i++
  ) {
    let error = 0
    for (let j = 1; j <= fade; j += 4) error += (clip[last - j] - clip[i - j]) ** 2
    if (error < best) {
      best = error
      loop = i
    }
  }
  for (let i = 1; i <= fade; i++) {
    const mix = 0.5 + 0.5 * Math.cos((Math.PI * i) / fade)
    clip[last - i] += mix * (clip[loop - i] - clip[last - i])
  }
  let peak = 0
  for (const x of clip) peak = Math.max(peak, Math.abs(x))
  const gain = Math.min(0.45 / peak, 0.085 / rms(clip.subarray(loop)))
  const pcm = Int16Array.from(clip, (v, i) =>
    Math.round(32767 * v * gain * Math.min(1, i / (rate * 0.002))),
  )
  return { rate, hz, loop, pcm }
}
// Suppress piercing upper partials in the detector path only. Some high reeds
// have a strong non-harmonic resonance above 8 kHz that fools periodicity tests.
export function analysisSignal(data: Float32Array, rate: number) {
  const w = (2 * Math.PI * 3000) / rate
  const alpha = Math.sin(w) / Math.SQRT2
  const b = (1 - Math.cos(w)) / (2 * (1 + alpha))
  const a1 = (-2 * Math.cos(w)) / (1 + alpha),
    a2 = (1 - alpha) / (1 + alpha)
  const output = new Float32Array(data.length)
  for (let i = 2; i < data.length; i++)
    output[i] = b * (data[i] + 2 * data[i - 1] + data[i - 2]) - a1 * output[i - 1] - a2 * output[i - 2]
  return output
}
export function analyze(data: Float32Array, rate: number, target: number): Report {
  let peak = 0,
    clipped = 0
  const cue = Math.round(quiet * rate)
  for (const value of data.subarray(cue)) {
    peak = Math.max(peak, Math.abs(value))
    if (Math.abs(value) >= 0.995) clipped++
  }
  const noise = roomLevel(data, rate)
  const report: Report = { noise: db(noise), peak: db(peak), seconds: 0 }
  const fail = (error: string) => ({ ...report, error })
  if (!Number.isFinite(peak) || data.length < minimumFrames(rate))
    return fail(tr('process.inputInterruptedRecordAgain'))
  if (clipped >= 3) return fail(tr('process.clippingDetectedMoveAwayFromThe'))
  const step = hop(rate)
  const detector = PitchDetector.forFloat32Array(size)
  // Pitch detection is separate from the final sustained-level check.
  const floor = Math.max(0.003, noise * 1.5)
  let first = -1,
    run = 0,
    longest = 0,
    best = 0
  const filtered = analysisSignal(data, rate)
  const frames: number[] = []
  const heard: number[] = []
  const gains: number[] = []
  const runs: { start: number; count: number }[] = []
  let loud = 0
  for (let i = cue; i + size <= data.length; i += step) {
    const block = data.subarray(i, i + size)
    const gain = rms(block)
    gains.push(gain)
    loud = Math.max(loud, gain)
    if (gain >= floor && first < 0) first = i
    const [hz, clarity] =
      gain >= floor ? detector.findPitch(filtered.subarray(i, i + size), rate) : [0, 0]
    const valid = clarity >= 0.89 && hz >= 90 && hz <= 4000
    if (valid) heard.push(hz)
    frames.push(hz)
    run = valid && Math.abs(pitchError(hz, target)) <= 48 ? run + 1 : 0
    if (run === required) runs.push({ start: frames.length - run, count: run })
    else if (run > required) runs[runs.length - 1].count = run
    if (run > longest) {
      longest = run
      best = frames.length - run
    }
  }
  if (loud < 0.003) return fail(tr('process.singleNoteTooQuietMoveCloser'))
  const tooClose = () => {
    // A held note in the lead-in is not a measurement of background noise.
    const early = [0.22, 0.42].every((t) => {
      const i = Math.round(t * rate)
      const [hz, clarity] = detector.findPitch(filtered.subarray(i, i + size), rate)
      return clarity >= 0.89 && Math.abs(pitchError(hz, target)) <= 48
    })
    if (early) return fail(tr('process.targetNoteDetectedDuringSetupWait'))
    return fail(tr('process.instrumentTooCloseToTheNoise'))
  }
  report.seconds = longest ? ((longest - 1) * step + size) / rate : 0
  if (heard.length) report.cents = Math.round(pitchError(median(heard), target))
  if (longest < required) {
    if (report.cents !== undefined && Math.abs(report.cents) > 48)
      return fail(tr('process.offPitchCheckTheHoleBreath'))
    if (loud < noise * 10 ** (minContrast / 20)) return tooClose()
    return fail(tr('process.steadyNoteTooShortHoldFor'))
  }
  // Rank complete contiguous regions before considering a shorter steady
  // window. Never concatenate notes across rests or take a loud peak as SNR.
  let quality = -Infinity
  function consider(start: number, count: number, whole = false) {
    const slice = frames.slice(start, start + count)
    const center = median(slice)
    if (!whole && Math.abs(pitchError(center, target)) > 25) return
    const spread = slice.map((f) => Math.abs(pitchError(f, center))).sort((a, b) => a - b)[
      Math.floor(count * 0.9)
    ]
    const snr = 20 * Math.log10(median(gains.slice(start, start + count)) / Math.max(0.00001, noise))
    if (Math.round(spread) > 18 || snr < minContrast) return
    const score =
      (whole ? 2 : 0) +
      Math.min(count, 55) * 0.45 +
      Math.min(snr, 32) * 0.15 -
      spread -
      Math.abs(pitchError(center, target)) * 0.22
    if (score > quality) {
      quality = score
      best = start
      longest = count
    }
  }
  for (const region of runs) {
    consider(region.start, region.count, true)
    for (let offset = 0; offset + required <= region.count; offset++) {
      const count = Math.min(55, region.count - offset)
      if (count !== region.count) consider(region.start + offset, count)
      if (count > required) consider(region.start + offset, required)
    }
  }
  report.seconds = ((longest - 1) * step + size) / rate
  // Check the level of the same continuous pitched interval we will keep.
  // One unrelated peak must not qualify an otherwise buried note.
  const level = median(gains.slice(best, best + longest))
  const ratio = level / Math.max(noise, 0.00001)
  report.contrast = Math.floor(20 * Math.log10(ratio))
  if (report.contrast < minContrast) return tooClose()
  const pitches = frames.slice(best, best + longest)
  const hz = median(pitches)
  report.cents = Math.round(pitchError(hz, target))
  const deviations = pitches.map((x) => Math.abs(pitchError(x, hz))).sort((a, b) => a - b)
  report.spread = Math.round(deviations[Math.floor(deviations.length * 0.9)])
  if (report.spread > 18) return fail(tr('process.pitchVariesTooMuchKeepAirflow'))
  const stable = cue + step * best
  // Detector windows can straddle almost 100 ms of silence. Locate the
  // first audible 4 ms block separately and leave 6 ms for the natural attack.
  const earliest = Math.max(first, stable - Math.round(0.14 * rate))
  const tick = Math.round(rate * 0.004)
  let start = earliest
  for (let i = earliest; i < stable + size; i += tick) {
    if (rms(data.subarray(i, i + tick)) >= floor) {
      start = Math.max(earliest, i - Math.round(rate * 0.006))
      break
    }
  }
  const end = Math.min(start + Math.round(2.3 * rate), stable + (longest - 1) * step + size)
  report.region = { start, end }
  report.take = prepare(data, rate, hz, start, end, stable)
  return report
}
