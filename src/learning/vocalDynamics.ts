import type { VocalNote } from './vocalImport'

export const framesPerSecond = 50
export type Mix = { left: Float32Array; right?: Float32Array }

// Level estimates share one clock across 16 kHz previews, 22.05 kHz
// lightweight analysis and 44.1 kHz originals. Measure both stereo channels
// before downmixing so out-of-phase backing still contributes to the mix.
export function levels(input: Float32Array, rate: number, right?: Float32Array) {
  const hop = rate / framesPerSecond
  const frames = new Float32Array(Math.ceil(input.length / hop))
  for (let i = 0; i < frames.length; i++) {
    const end = Math.min(input.length, (i + 1) * hop)
    let power = 0
    for (let j = i * hop; j < end; j++) {
      power += input[j] ** 2
      if (right) power += right[j] ** 2
    }
    frames[i] = Math.sqrt(power / (hop * (right ? 2 : 1)))
  }
  return frames
}

// Compare separated energy to the simultaneous mix. The spectral mask has
// a nonzero floor (~0.35 in mono), unlike the neural separator. Suppress a
// residual only if a stronger, clearly separated foreground is also present.
export function backingFrames(lead: Float32Array, mix: Float32Array, neural: boolean) {
  const active: number[] = []
  for (let i = 0; i < lead.length; i++) {
    if (lead[i] > 0.001 && mix[i] > 0 && lead[i] > (neural ? 0.2 : 0.55) * mix[i]) active.push(lead[i])
  }
  if (active.length < 0.2 * framesPerSecond) return
  active.sort((a, b) => a - b)
  const typical = active[active.length >> 1]
  const quiet = typical * (neural ? 0.16 : 0.5)
  const limit = neural ? 0.065 : 0.39
  const weak = (i: number) => mix[i] > 0.1 * typical && lead[i] < quiet && lead[i] < limit * mix[i]
  const mask = new Uint8Array(lead.length)
  // Keep individual transients, short dips in level and phrase endings.
  for (let i = 0; i < lead.length;) {
    if (!weak(i)) {
      i++
      continue
    }
    const start = i
    while (i < lead.length && weak(i)) i++
    if (i - start >= 0.1 * framesPerSecond) mask.fill(1, start, i)
  }
  return mask
}

// A vowel may be articulated twice at the same pitch without a silent
// frame. Require a deep local release followed by a fast sustained attack.
// Keep explicit model boundaries, including attacks closer than this test.
export function articulate(notes: VocalNote[], level: Float32Array, backing?: Uint8Array) {
  const out: VocalNote[] = []
  const quiet = (i: number) => level[i] < 1e-6 || !!backing?.[i]
  for (const note of notes) {
    const first = Math.round(note.start * framesPerSecond)
    const end = Math.min(level.length, Math.round(note.end * framesPerSecond))
    if (backing && end > first) {
      let rejected = 0
      for (let i = first; i < end; i++) rejected += backing[i]
      if (rejected >= 0.9 * (end - first)) continue
    }
    let start = note.start
    for (let i = first + 3; i <= end - 3; i++) {
      // When a model event spans observed silence, leave that interval
      // blank. A gap in the pitch estimates alone is not evidence of a rest.
      if (quiet(i)) {
        const gap = i
        while (i < end && quiet(i)) i++
        if (i - gap >= 2 && i <= end - 3 && !quiet(gap - 1)) {
          out.push({ ...note, start, end: gap / framesPerSecond })
          start = i / framesPerSecond
          i += 2
        }
        continue
      }
      if (i < first + 5 || i > end - 5 || i / framesPerSecond - start < 0.09) continue
      const before = Math.min(level[i - 5], level[i - 4])
      const after = Math.min(level[i], level[i + 1], level[i + 2])
      if (after < 0.001 || level[i - 1] >= 0.32 * Math.min(before, after)) continue
      const at = i / framesPerSecond
      out.push({ ...note, start, end: at })
      start = at
      i += 4
    }
    out.push(start === note.start ? note : { ...note, start })
  }
  return out
}
