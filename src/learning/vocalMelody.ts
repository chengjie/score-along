import { levels, type Mix } from './vocalDynamics'
import { centeredHarmonics } from './vocalHarmonics'
import type { VocalNote } from './vocalImport'
import { repeatedPitches } from './vocalRepeats'
import { estimateVocalKey } from './vocalRhythm'

type Frame = { pitch: number; weight: number; yin?: number }
export type Frames = readonly (Frame | undefined)[]
const tick = (time: number) => Math.ceil(time * 100 - 1e-6)

// Continuous estimates must refer to the same pitch on the same frame.
// A missing measurement contributes neither support nor opposition.
export function joint(f: Frame | undefined) {
  return f && f.weight >= 0.35 && f.yin !== undefined && Math.abs(f.pitch - f.yin) < 0.45
    ? 0.4 * f.pitch + 0.6 * f.yin
    : undefined
}

export function support(note: VocalNote, frames: Frames, midi = note.midi) {
  const lo = tick(note.start),
    hi = tick(note.end),
    size = hi - lo
  const pad = Math.min(8, Math.floor(size / 5))
  let count = 0,
    hits = 0,
    center = 0,
    inner = 0,
    close = 0,
    streak = 0,
    best = 0,
    drift = 0,
    conflict = 0,
    above = 0,
    below = 0,
    holes = 0,
    missing = 0,
    weak = 0,
    silent = 0
  const offsets: number[] = []
  for (let i = lo; i < hi; i++) {
    const frame = frames[i]
    holes = frame ? 0 : holes + 1
    missing = Math.max(missing, holes)
    const core = i >= lo + pad && i < hi - pad
    weak = core && (!frame || frame.weight < 0.24) ? weak + 1 : 0
    silent = Math.max(silent, weak)
    const p = joint(frame)
    if (p === undefined) {
      streak = drift = 0
      continue
    }
    const d = p - midi
    const near = Math.abs(d) < 0.5
    offsets.push(d)
    count++
    if (near) hits++
    if (Math.abs(d) < 0.38) close++
    if (core) {
      inner++
      if (near) center++
    }
    if (d >= 0.5) above++
    if (d <= -0.5) below++
    streak = near ? streak + 1 : 0
    best = Math.max(best, streak)
    const dir = near ? 0 : Math.sign(d)
    drift = dir && Math.sign(drift) === dir ? drift + dir : dir
    conflict = Math.max(conflict, Math.abs(drift))
  }
  offsets.sort((a, b) => a - b)
  return {
    size,
    count,
    hits,
    center,
    inner,
    close,
    best,
    conflict,
    above,
    below,
    missing,
    silent,
    offset: offsets[count >> 1],
  }
}

function fits(f: Frame | undefined, pitch: number) {
  const p = joint(f)
  return p !== undefined && Math.abs(p - pitch) < 0.5
}

// Optimise only the shared cut. A pitch slide through a third pitch has
// little weight. Never turn a rest, skipped model frame or repeated attack
// into a transition.
function transition(a: VocalNote, b: VocalNote, frames: Frames, anchored = false) {
  if (a.midi === b.midi || Math.abs(a.midi - b.midi) > 7 || Math.abs(a.end - b.start) > 1e-6) return
  const pivot = tick(b.start)
  let cut = b.start,
    best = 1.45
  for (const dir of [-1, 1]) {
    const to = dir === 1 ? a : b,
      from = dir === 1 ? b : a
    const width = Math.min(20, Math.floor((from.end - from.start) * 100 * 0.48))
    let score = 0,
      run = 0,
      weak = 0
    for (let j = 0; j < width; j++) {
      const i = dir === 1 ? pivot + j : pivot - 1 - j
      const f = frames[i]
      if (!f || f.weight === 0) break
      const p = joint(f)
      weak = f.weight < 0.28 ? weak + 1 : 0
      if (weak > 2) break
      const good = fits(f, to.midi)
      const bad = fits(f, from.midi)
      run = good ? run + 1 : 0
      score += (good ? 1 : bad ? -1.4 : p === undefined ? -0.12 : -0.2) - 0.07
      if (run >= 2 && score > best) {
        cut = (i + dir * 0.5) / 100
        best = score
      }
    }
  }
  if (cut === b.start || (anchored && Math.abs(cut - b.start) > 0.05 + 1e-6)) return
  const left = { ...a, end: cut },
    right = { ...b, start: cut }
  // Both pitches must have their own sustained landing.
  if ([left, right].some((n) => n.end - n.start < 0.08 || support(n, frames).best < 4)) return
  a.end = b.start = cut
  a.auto ??= 'timing'
  b.auto ??= 'timing'
}

export function followMelody(
  notes: VocalNote[],
  frames: Frames,
  protectedOnset?: (time: number) => boolean,
) {
  const repeats = repeatedPitches(notes)
  const key = estimateVocalKey(notes)
  const inScale = (p: number) => [0, 2, 4, 5, 7, 9, 11].includes((p - 7 * key.fifths + 60) % 12)
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i]
    const s = support(n, frames)
    if (
      s.missing ||
      s.silent >= 3 ||
      s.count < 0.45 * s.size ||
      !Number.isFinite(s.offset) ||
      Math.abs(s.offset) < 0.5
    )
      continue
    const target = n.midi + Math.round(s.offset)
    if (Math.abs(target - n.midi) > 2 || target < 0 || target > 127 || n.auto === 'octave') continue
    const repeat = repeats.get(i)
    if (repeat !== undefined && repeat !== target) continue
    const t = support(n, frames, target)
    const common =
      repeat === target || (key.keyConfidence > 0.35 && inScale(target) && !inScale(n.midi))
    if (
      t.best >= 7 &&
      t.hits >= t.count * (common ? 0.6 : 0.72) &&
      t.center >= t.inner * 0.65 &&
      t.close >= 0.45 * t.count &&
      s.best < 6
    ) {
      n.midi = target
      n.auto = 'pitch'
    }
  }
  for (let i = 1; i < notes.length; i++) {
    transition(notes[i - 1], notes[i], frames, protectedOnset?.(notes[i].start))
  }
  return repeats
}

// Test against the original stereo mix when the isolated voice disagrees.
// A mono/stereo harmonic estimate alone cannot establish a singer's pitch.
export function melodyReviewer(frames: Frames, mix: Mix, a4: number) {
  const harmonics = centeredHarmonics(mix, 44100, a4)
  function corroboration(n: VocalNote) {
    let count = 0,
      matched = 0
    for (let i = tick(n.start) | 1; i < tick(n.end); i += 2) {
      const f = frames[i]
      if (f?.yin === undefined) continue
      const other = harmonics(i >> 1)
      if (!other || Math.abs(other.pitch - f.yin) > 0.4) continue
      count++
      if (Math.abs(other.pitch - n.midi) < 0.5) matched++
    }
    return { count, matched }
  }
  return (n: VocalNote, repeat?: number) => {
    const s = support(n, frames)
    const { pitch, voice } = n.evidence!
    const offset = Math.abs(s.offset)
    // Repeated attacks, weak consonants and unvoiced frames lower confidence
    // for different reasons. A single strong core can survive a weak edge.
    const conflict =
      (offset > 0.6 && s.count >= 0.45 * s.size) ||
      (s.conflict >= Math.max(9, 0.32 * s.size) && s.hits < 0.58 * s.count)
    const weak = voice < 0.38 || s.missing >= 2
    if (n.review === 'backing' || weak || conflict) {
      n.risk = 'high'
      if (conflict && n.review !== 'backing') n.review = 'pitch'
      return
    }
    const strong = s.hits >= 0.72 * s.count && s.best >= 5 && s.count >= 0.2 * s.size && pitch >= 0.6
    const broken = s.silent >= 6 && !(strong && s.best >= 7) && n.risk !== 'pass'
    const divided = s.hits <= 0.5 * s.count && s.count >= Math.max(10, 0.5 * s.size) && offset > 0.3
    const uncertain = s.hits <= 0.55 * s.count || s.conflict >= 8 || n.risk !== 'pass'
    const cross = uncertain ? corroboration(n) : { count: 0, matched: 0 }
    const opposed =
      cross.count >= 5 &&
      cross.matched < 0.4 * cross.count &&
      (s.hits <= 0.55 * s.count || s.conflict >= 8)
    // A balanced oscillation about the centre differs from a one-sided
    // slide. Require a stable landing even on notes heard in another verse.
    const vibrato =
      Math.max(s.above, s.below) < 0.34 * s.count &&
      s.center >= 0.4 * s.inner &&
      offset < 0.24 &&
      pitch >= 0.64 &&
      s.best >= 5
    const stable =
      (s.count >= 6 && s.hits > 0.55 * s.count && offset < 0.36) ||
      (s.best >= 7 && s.best >= 0.45 * s.count && offset < 0.38)
    const core = s.center >= 0.62 * s.inner && s.best >= 0.35 * s.size && pitch > 0.68 && voice > 0.45
    const aligned =
      s.hits >= 0.5 * s.count && cross.count >= 4 && cross.matched > 0.7 * cross.count && offset < 0.5
    const evidence = s.count >= 0.28 * s.size && s.best >= 4 && (stable || core || vibrato || aligned)
    const trusted = n.risk === 'pass' && s.count >= 5 && s.hits >= 0.5 * s.count
    const verify =
      n.auto === 'octave' ||
      (repeat !== undefined && repeat !== n.midi) ||
      broken ||
      s.missing ||
      divided ||
      opposed ||
      !(trusted || strong || evidence)
    n.risk = verify ? 'check' : 'pass'
    if (!verify) delete n.review
    else if (divided || opposed) n.review = 'pitch'
  }
}

// GAME sometimes omits the end of a phrase. Only admit a new note beside
// an existing phrase, with a sustained periodic lead above the backing AND
// a matching harmonic family in the original mix. Keep real pauses intact.
function recoverVoice(notes: VocalNote[], frames: Frames, lead: Float32Array, mix: Mix, a4: number) {
  const harmonics = centeredHarmonics(mix, 44100, a4)
  const raw = levels(mix.left, 44100, mix.right)
  const vocal = levels(lead, 16000)
  const result: VocalNote[] = []
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i],
      next = notes[i + 1]
    result.push(n)
    const end = next?.start ?? lead.length / 16000
    if (end - n.end < 0.18) continue
    let at = tick(n.end)
    const hi = Math.min(tick(end), at + 60, frames.length)
    while (at < hi) {
      const begin = at
      while (at < hi && (frames[at]?.weight ?? 0) >= 0.48) at++
      if (at - begin >= 18 && begin / 100 - n.end < 0.12) {
        const pitches: number[] = []
        for (let t = begin; t < at; t++) {
          const p = joint(frames[t])
          if (p !== undefined) pitches.push(p)
        }
        const midi = Math.round(pitches.sort((a, b) => a - b)[pitches.length >> 1])
        if (!Number.isFinite(midi) || midi === n.midi || Math.abs(midi - n.midi) > 7) break
        let matches = 0,
          run = 0,
          longest = 0
        for (let t = begin; t < at; t++) {
          const k = t >> 1
          if (fits(frames[t], midi) && vocal[k] > 0.35 * raw[k] && vocal[k] > 0.004) {
            longest = Math.max(longest, ++run)
            if (t % 2 && Math.abs((harmonics(k)?.pitch ?? NaN) - midi) < 0.5) matches++
          } else run = 0
        }
        if (longest >= 10 && matches >= 3) {
          // Do not extend into a slide or into a gap around the landing.
          let lo = begin,
            hi = at
          while (lo < hi && !fits(frames[lo], midi)) lo++
          while (hi > lo && !fits(frames[hi - 1], midi)) hi--
          const note: VocalNote = {
            start: Math.max(n.end, (lo - 0.5) / 100),
            end: Math.min(end, (hi - 0.5) / 100),
            midi,
            auto: 'pitch',
          }
          const s = support(note, frames)
          if (hi - lo >= 16 && s.hits >= 0.66 * (hi - lo)) result.push(note)
        }
      }
      at++
    }
  }
  return result
}

// A second stable landing can be hidden inside a single model event.
// Require two sustained pitches, no oscillation back to the first pitch,
// and a clear step. A vibrato or unvoiced transition is not a new note.
function twoPitches(n: VocalNote, frames: Frames) {
  if (n.end - n.start < 0.25 || n.risk === 'pass' || n.auto === 'octave' || n.review === 'backing')
    return
  const lo = tick(n.start),
    hi = tick(n.end)
  for (const dir of [-1, 1]) {
    const start = dir > 0 ? lo : hi - 1
    for (let offset = 0; offset <= 4; offset++) {
      const target = Math.round(joint(frames[start + offset * dir]) ?? NaN)
      if (!(Math.abs(target - n.midi) >= 1 && Math.abs(target - n.midi) <= 5)) continue
      let stop = offset,
        agree = 0
      for (let j = offset; j < hi - lo && j <= stop + 1; j++) {
        const f = frames[start + j * dir]
        if (!f || f.weight < 0.24) break
        if (fits(f, target)) {
          agree++
          stop = j + 1
        }
      }
      if (agree < 10 || hi - lo - stop < 12) continue
      const cut = (start + dir * (stop - 0.5)) / 100
      const a = { ...n, end: cut },
        b = { ...n, start: cut }
      const [moved, kept] = dir > 0 ? [a, b] : [b, a]
      moved.midi = target
      const hit = support(moved, frames),
        rest = support(kept, frames)
      if (
        hit.missing ||
        rest.missing ||
        hit.silent ||
        rest.silent >= 3 ||
        Math.abs(hit.offset) > 0.3 ||
        rest.best < 5 ||
        rest.hits < 0.48 * rest.count ||
        Math.abs(target + hit.offset - n.midi - rest.offset) < 0.82
      )
        continue
      if (support(kept, frames, target).best >= 4) continue
      moved.auto = 'pitch'
      kept.auto ??= 'timing'
      return [a, b]
    }
  }
}

export function traceMelody(
  notes: VocalNote[],
  frames: Frames,
  lead: Float32Array,
  mix: Mix,
  a4: number,
) {
  const extended = recoverVoice(notes, frames, lead, mix, a4)
  const out: VocalNote[] = []
  for (let i = 0; i < extended.length; i++) {
    const n = extended[i],
      pair = twoPitches(n, frames)
    if (pair) out.push(...pair)
    else out.push(n)
  }
  return out.length <= 5000 ? out : notes
}
