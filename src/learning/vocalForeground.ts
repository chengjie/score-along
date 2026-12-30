import { levels, type Mix } from './vocalDynamics'
import type { VocalNote } from './vocalImport'

type Trace = readonly ({ pitch: number; weight: number; yin?: number } | undefined)[]
const tick = (t: number) => Math.ceil(t * 100 - 1e-6)

// Correlate the separated signal with each original channel. Loud sideways
// instruments alone do not imply that the singer is off-centre.
function lateral(n: VocalNote, lead: Float32Array, { left, right }: Mix) {
  if (!right || right === left) return false
  let power = 0,
    l = 0,
    r = 0,
    ll = 0,
    rr = 0
  for (let i = Math.ceil(n.start * 16000); i < n.end * 16000; i++) {
    const j = Math.round((i * 44100) / 16000)
    power += lead[i] ** 2
    l += left[j] * lead[i]
    r += right[j] * lead[i]
    ll += left[j] ** 2
    rr += right[j] ** 2
  }
  if (!(power > 0 && power < (0.2 ** 2 * (ll + rr)) / 2)) return false
  // Normalise by channel power so a gain imbalance on a common source
  // does not look like a second singer panned hard left or right.
  const a = Math.abs(l) / Math.sqrt(power * ll)
  const b = Math.abs(r) / Math.sqrt(power * rr)
  return Math.max(a, b) > 0.5 && Math.min(a, b) < 0.2
}

// A brief excursion through a neighbouring pitch can belong to one vowel.
// Require voiced, unbroken shoulders and no separate attack or pitch landing.
function ornament(a: VocalNote, b: VocalNote, c: VocalNote, frames: Trace, rms: Float32Array) {
  if (
    Math.abs(a.end - b.start) > 1e-6 ||
    Math.abs(c.start - b.end) > 1e-6 ||
    b.end - b.start > 0.18 ||
    b.end - b.start > Math.min(a.end - a.start, c.end - c.start) ||
    Math.min(a.end - a.start, c.end - c.start) < 0.12 ||
    b.risk === 'pass' ||
    a.auto === 'octave' ||
    b.auto === 'octave' ||
    c.auto === 'octave' ||
    a.midi === b.midi ||
    c.midi === b.midi ||
    Math.max(Math.abs(a.midi - b.midi), Math.abs(c.midi - b.midi)) > 2 ||
    (a.midi !== c.midi && (b.midi - a.midi) * (c.midi - b.midi) < 0)
  )
    return
  const first = tick(b.start),
    last = tick(b.end)
  const dir = Math.sign(c.midi - a.midi)
  let landing = 0,
    before = 0,
    after = 0,
    cut = 0
  let low = Infinity,
    high = 0
  for (let i = first - 5; i < last + 5; i++) {
    const f = frames[i],
      level = rms[i >> 1]
    if (!f || f.weight < 0.28 || !(level > 0.0001)) return
    low = Math.min(low, level)
    high = Math.max(high, level)
    if (low < 0.33 * high) return
    if (i < first) {
      before += Number(Math.abs(f.pitch - a.midi) < 0.6)
      continue
    }
    if (i >= last) {
      after += Number(Math.abs(f.pitch - c.midi) < 0.6)
      continue
    }
    if (Math.abs(f.pitch - b.midi) > 2.5) return
    const holds =
      Math.abs(f.pitch - b.midi) < 0.36 || (f.yin !== undefined && Math.abs(f.yin - b.midi) < 0.36)
    landing = holds ? landing + 1 : 0
    if (landing >= 4) {
      // Four observations close to the same semitone can just be part
      // of a smooth portamento. A settled plateau has little net motion.
      const start = frames[i - 3]!
      if (
        Math.abs(f.pitch - start.pitch) < 0.23 ||
        (f.yin !== undefined && start.yin !== undefined && Math.abs(f.yin - start.yin) < 0.23)
      )
        return
    }
    if (dir && dir * (f.pitch - (a.midi + c.midi) / 2) >= 0) {
      if (!cut) cut = i / 100
    } else if (cut && dir * (f.pitch - (a.midi + c.midi) / 2) < -0.25) return
  }
  if (before >= 3 && after >= 3) return cut || b.end
}

// A repeated syllable can be sung at exactly the previous pitch. Preserve
// it unless the vowel runs through the join without even a brief break in
// periodicity. Inspect 10 ms waveform blocks so the pitch tracker's longer
// analysis window cannot mask a consonant or a phase reset.
function continuousVowel(a: VocalNote, b: VocalNote, frames: Trace, lead: Float32Array, a4: number) {
  if (
    a.midi !== b.midi ||
    Math.abs(a.end - b.start) > 1e-6 ||
    a.auto === 'octave' ||
    b.auto === 'octave'
  )
    return false
  const shorter = Math.min(a.end - a.start, b.end - b.start)
  const fragment = shorter <= 0.24
  const join = tick(b.start),
    span = Math.min(Math.floor(shorter * 100) - 1, fragment ? 8 : 12)
  if (span < 5) return false
  let low = Infinity,
    high = 0
  for (let i = join - span; i < join + span; i++) {
    const f = frames[i]
    const tolerance = fragment ? 0.55 : 0.35
    if (
      !f ||
      f.weight < (fragment ? 0.5 : 0.75) ||
      Math.abs(f.pitch - a.midi) > tolerance ||
      (f.yin !== undefined && Math.abs(f.yin - a.midi) > tolerance)
    )
      return false
    const hz = a4 * 2 ** (((f.yin ?? f.pitch) - 69) / 12)
    const lag = Math.round(16000 / hz)
    const start = i * 160
    if (!(lag >= 2 && lag <= 240 && start > lag && start + 160 <= lead.length)) return false
    let power = 0
    for (let j = start; j < start + 160; j++) power += lead[j] ** 2
    low = Math.min(low, power)
    high = Math.max(high, power)
    if (!(low > 0.00001 && low > high * (fragment ? 0.2 : 0.4))) return false
    let best = Infinity
    for (let k = lag - 1; k <= lag + 1; k++) {
      let residual = 0
      for (let j = start; j < start + 160; j++) residual += (lead[j] - lead[j - k]) ** 2
      best = Math.min(best, residual / power)
    }
    if (best > (fragment ? 0.35 : 0.2)) return false
  }
  return true
}

export function foregroundNotes(
  notes: readonly VocalNote[],
  frames: Trace,
  lead: Float32Array,
  mix: Mix,
  a4 = 440,
  protectedOnset?: (time: number) => boolean,
): VocalNote[] {
  const rms = levels(lead, 16000)
  const active = Array.from(rms)
    .filter((x) => x > 0.001)
    .sort((a, b) => a - b)
  const typical = active[active.length >> 1] ?? 0
  const out: VocalNote[] = []
  for (let j = 0; j < notes.length; j++) {
    const n = notes[j],
      prev = notes[j - 1],
      next = notes[j + 1]
    // Only isolated, weak, poorly supported events qualify. Preserve phrase
    // tails, pickups and mono recordings where panning evidence is absent.
    if (
      (prev || next) &&
      (!prev || n.start - prev.end >= 0.25) &&
      (!next || next.start - n.end >= 0.25) &&
      n.risk !== 'pass' &&
      n.end - n.start >= 0.08 &&
      n.end - n.start <= 0.65
    ) {
      let weak = true
      for (let i = tick(n.start); i < tick(n.end); i++) {
        const f = frames[i]
        if (
          !f ||
          rms[i >> 1] > 0.4 * typical ||
          (f.weight >= 0.65 &&
            Math.abs(f.pitch - n.midi) < 0.5 &&
            f.yin !== undefined &&
            Math.abs(f.yin - n.midi) < 0.5)
        ) {
          weak = false
          break
        }
      }
      if (weak && lateral(n, lead, mix)) continue
    }
    const a = out.at(-1)
    if (a && continuousVowel(a, n, frames, lead, a4) && !protectedOnset?.(n.start)) {
      a.end = n.end
      a.auto = 'timing'
      continue
    }
    const cut = a && next ? ornament(a, n, next, frames, rms) : undefined
    if (a && cut !== undefined && !protectedOnset?.(n.start) && !protectedOnset?.(next.start)) {
      a.auto = 'timing'
      if (a.midi === next.midi) a.end = next.end
      else {
        a.end = cut
        out.push({ ...next, start: cut, auto: 'timing' })
      }
      j++
    } else out.push({ ...n })
  }
  return out
}
