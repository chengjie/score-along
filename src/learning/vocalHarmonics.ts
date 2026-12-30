import FFT from 'fft.js'
import { framesPerSecond, type Mix } from './vocalDynamics'
import type { VocalNote } from './vocalImport'

export type Harmonic = {
  pitch: number
  hits: number
  centered: number
  richness: number
  dominance: number
  spread: number
}

// An independent estimate from the original channels. The periodicity
// detector on the separated signal can lock to a bass overtone or lose the
// pitch completely when two sources have comparable levels.
export function centeredHarmonics(source: Mix, rate: number, tuning: number) {
  const size = 2048,
    hop = rate / framesPerSecond
  const fft = new FFT(size)
  const center = fft.createComplexArray(),
    side = fft.createComplexArray()
  const frame = new Float32Array(size)
  const window = Float32Array.from(
    { length: size },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size),
  )
  const step = rate / size
  const limit = Math.ceil(4200 / step)
  const power = new Float32Array(limit + 1)
  const freq = new Float32Array(limit),
    gain = new Float32Array(limit),
    focus = new Float32Array(limit)
  const { left, right } = source
  return (index: number): Harmonic | undefined => {
    const start = Math.round((index + 0.5) * hop) - size / 2
    const first = Math.max(0, -start),
      end = Math.min(size, left.length - start)
    if (first || end < size) frame.fill(0)
    for (let j = first; j < end; j++) {
      const i = start + j
      frame[j] = window[j] * (left[i] + (right?.[i] ?? left[i])) * 0.5
    }
    fft.realTransform(center, frame)
    if (right) {
      for (let j = first; j < end; j++) {
        const i = start + j
        frame[j] = window[j] * (left[i] - right[i]) * 0.5
      }
      fft.realTransform(side, frame)
    }
    let lateral = 0,
      total = 0
    for (let b = 0; b <= limit; b++) {
      power[b] = center[2 * b] ** 2 + center[2 * b + 1] ** 2
      lateral += side[2 * b] ** 2 + side[2 * b + 1] ** 2
      total += power[b]
    }
    let count = 0,
      peak = 0
    for (let b = 6; b < limit; b++) {
      if (power[b] <= power[b - 1] || power[b] < power[b + 1]) continue
      const p = Math.sqrt(power[b])
      const off = Math.sqrt(side[2 * b] ** 2 + side[2 * b + 1] ** 2)
      // Discount components also prominent in the stereo difference.
      if (p < 0.01 || off >= p * 0.8) continue
      const a = Math.sqrt(power[b - 1]),
        c = Math.sqrt(power[b + 1])
      freq[count] = (b + (0.5 * (a - c)) / (a - 2 * p + c)) * step
      focus[count] = (p * p) / (p * p + off * off)
      gain[count] = (p - off) * focus[count]
      peak = Math.max(peak, gain[count++])
    }
    // Score a family of partials, allowing for FFT resolution and small
    // tuning differences. Require an odd upper partial to reject an octave
    // below the actual fundamental supported only by even multiples.
    let best = 0,
      runner = 0,
      pitch = 0,
      hits = 0,
      centered = 0,
      richness = 0
    for (let i = 0; i < count; i++) {
      if (freq[i] < 80 || gain[i] < peak * 0.12) continue
      if (freq[i] > 1100) break
      let score = gain[i],
        amount = gain[i],
        hz = gain[i] * freq[i],
        align = focus[i]
      let parts = 1,
        odd = false,
        j = i + 1
      for (let k = 2; k <= 10; k++) {
        const target = freq[i] * k
        const tolerance = 7 + 0.009 * target
        while (j < count && freq[j] < target - tolerance) j++
        if (j === count) break
        let top = -1
        while (j < count && freq[j] <= target + tolerance) {
          if (gain[j] > peak * 0.08 && (top < 0 || gain[j] > gain[top])) top = j
          j++
        }
        if (top < 0) continue
        if (k % 2) odd = true
        parts++
        amount += gain[top]
        hz += (freq[top] * gain[top]) / k
        score += gain[top] / Math.sqrt(k)
        align += focus[top]
      }
      if (parts < 3 || !odd) continue
      score *= Math.sqrt(parts)
      if (score > best) {
        runner = best
        best = score
        pitch = 69 + 12 * Math.log2(hz / amount / tuning)
        hits = parts
        centered = align / parts
        richness = amount / peak
      } else runner = Math.max(runner, score)
    }
    if (!best || peak < 0.25) return
    return {
      pitch,
      hits,
      centered,
      richness,
      dominance: 1 - runner / best,
      spread: lateral / (total + lateral),
    }
  }
}

// A centred instrument can be very periodic too. Use groups of coherent,
// gently moving partials as evidence for a vocal phrase. Without enough such
// evidence keep the single-source detector (e.g. calibration and mono clips).
export function guideMelody(
  harmonic: (Harmonic | undefined)[],
  pitches: Float32Array,
  confidence: Float32Array,
  silent: Uint8Array,
) {
  const n = pitches.length
  const stable = new Uint8Array(n)
  let run = 0
  for (let i = 0; i < n; i++) {
    const h = harmonic[i]
    if (!h || h.centered < 0.86 || h.richness < 1.2 || h.dominance < 0.1) {
      run = 0
      continue
    }
    run = run && Math.abs(h.pitch - harmonic[i - 1]!.pitch) <= 0.8 ? run + 1 : 1
    if (run >= 3) stable.fill(1, i - 2, i + 1)
  }
  // Count small pitch movements over 40 ms. Prefix sums keep the cost of
  // checking one- and two-second neighbourhoods independent of clip length.
  const events = new Int32Array(n + 1)
  let wide = 0
  for (let i = 0; i < n; i++) {
    events[i + 1] = events[i]
    if ((harmonic[i]?.spread ?? 0) > 0.055) wide++
    if (!stable[i - 1] || !stable[i] || !stable[i + 1]) continue
    const h = harmonic[i]!
    if (h.centered < 0.93 || h.richness < 1.5 || h.hits < 4) continue
    const motion = Math.abs(harmonic[i + 1]!.pitch - harmonic[i - 1]!.pitch)
    if (motion > 0.08 && motion < 0.8) events[i + 1]++
  }
  if (events[n] < Math.max(12, n * 0.01) || wide < Math.max(12, n * 0.025)) return
  const direct = pitches.slice()
  const nearby = (i: number, radius: number) =>
    events[Math.min(n, i + radius + 1)] - events[Math.max(0, i - radius)]
  for (let i = 0; i < n; i++) {
    if (!stable[i] || nearby(i, framesPerSecond * 2) < 2) continue
    const h = harmonic[i]!
    const pitch = pitches[i]
    if (Math.abs(h.pitch - pitch) < 0.6) {
      pitches[i] = (pitch + h.pitch) / 2
      continue
    }
    // Only substitute an observed candidate, never extrapolate a contour.
    if (h.centered < 0.9 || h.richness < 1.35) continue
    if (silent[i] && (h.hits < 4 || nearby(i, framesPerSecond) < 3)) continue
    pitches[i] = h.pitch
    confidence[i] = Math.min(0.94, 0.68 + 0.04 * h.hits)
    silent[i] = 0
  }
  return (notes: VocalNote[]) =>
    notes.filter((note, index) => {
      const first = Math.round(note.start * framesPerSecond)
      const last = Math.round(note.end * framesPerSecond)
      const length = last - first
      const center = Math.floor((first + last) / 2)
      let support = 0,
        agree = 0,
        clean = 0,
        periodic = 0
      for (let i = first; i < last; i++) {
        if (confidence[i] >= 0.96 && Math.abs(direct[i] - note.midi) < 0.45) periodic++
        if (stable[i] && Math.abs(harmonic[i]!.pitch - note.midi) < 0.7) {
          support++
          if (Math.abs(direct[i] - note.midi) < 0.7) agree++
          const h = harmonic[i]!
          if (h.centered > 0.95 && h.hits >= 4 && h.dominance > 0.25) clean++
        }
      }
      const local = nearby(center, framesPerSecond)
      const phrase = nearby(center, framesPerSecond * 2)
      const distant = phrase < 3
      const weak = support < Math.max(2, length * 0.25)
      // Preserve even very short notes when both methods agree, the
      // harmonic family is clear, or the isolated signal is strongly periodic.
      const reliable = agree >= length * 0.5 || clean >= length * 0.6 || periodic >= length * 0.7
      const jump = [notes[index - 1], notes[index + 1]].some(
        (other) =>
          other &&
          Math.max(note.start - other.end, other.start - note.end) < 0.15 &&
          Math.abs(other.midi - note.midi) >= 10,
      )
      if (distant && !reliable && (length < 12 || weak)) return false
      if (length < 5 && !reliable) return false
      if (jump && !reliable && (length < 6 || (weak && length < 8))) return false
      const sparse = phrase < 6 && local < (reliable ? 2 : 3)
      if (distant || sparse || (weak && (jump || length < 7))) {
        note.review = 'backing'
        note.confidence = Math.min(note.confidence ?? 1, 0.55)
      }
      return true
    })
}
