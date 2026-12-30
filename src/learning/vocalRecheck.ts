import { yieldAudioWork } from './vocalYield'
import type { VocalNote } from './vocalImport'
import { levels, type Mix } from './vocalDynamics'
import { followMelody, melodyReviewer, traceMelody } from './vocalMelody'
import { foregroundNotes } from './vocalForeground'
import { repeatedPitches } from './vocalRepeats'
import { reduceMelody, attacked, pulse } from './vocalReduction'
import { estimateVocalKey, type Rhythm } from './vocalRhythm'
import { vocalYin } from './vocalYin'

type Point = [number, number, number]
type Frame = { pitch: number; weight: number; yin?: number; checked?: boolean }
type Trace = (Frame | undefined)[]
const unit = (x: number) => Math.max(0, Math.min(1, x))
const tick = (seconds: number) => Math.ceil(100 * seconds - 1e-6)
const median = (values: number[]) => {
  if (!values.length) return NaN
  values.sort((a, b) => a - b)
  return (values[(values.length - 1) >> 1] + values[values.length >> 1]) / 2
}

// Native CREPE has an absolute 10 ms clock. Keep holes as holes, reject
// duplicate evidence and only run periodicity checks near uncertain events.
async function buildTrace(
  notes: readonly VocalNote[],
  track: readonly Point[],
  lead: Float32Array,
  a4: number,
  signal: AbortSignal,
) {
  const frames: Trace = new Array(Math.ceil(lead.length / 160))
  const rms = levels(lead, 16000)
  const shift = 12 * Math.log2(440 / a4)
  for (const [time, pitch, weight] of track) {
    const i = Math.round(time * 100)
    if (!(
      i >= 0 &&
      i < frames.length &&
      Math.abs(i - time * 100) < 0.01 &&
      Number.isFinite(pitch) &&
      Number.isFinite(weight)
    ))
      continue
    const p = pitch + shift
    const usable = p >= 0 && p <= 127 && rms[i >> 1] > 0.0001
    const prior = frames[i]
    if (!prior || prior.weight < weight) frames[i] = { pitch: p, weight: usable ? unit(weight) : 0 }
  }
  await checkPeriods(notes, frames, lead, a4, signal, false)
  return frames
}

async function checkPeriods(
  notes: readonly VocalNote[],
  frames: Trace,
  lead: Float32Array,
  a4: number,
  signal: AbortSignal,
  all: boolean,
) {
  let last = performance.now(),
    seen = -1
  for (const note of notes) {
    if (!all && (note.confidence ?? 0) >= 0.8 && !note.review) continue
    const end = Math.min(frames.length, tick(note.end) + (all ? 60 : 10))
    for (let i = Math.max(0, seen + 1, tick(note.start) - 10); i < end; i++) {
      seen = i
      if (i % 16 === 0 && performance.now() - last > 12) {
        await yieldAudioWork()
        signal.throwIfAborted()
        last = performance.now()
      }
      const frame = frames[i]
      if (!frame || frame.weight < 0.12 || frame.checked) continue
      frame.checked = true
      const y = vocalYin(lead, i / 100, a4)
      if (y && y.clarity >= 0.82) frame.yin = y.midi
    }
  }
}

function center(note: VocalNote) {
  const pad = Math.min(0.1, (note.end - note.start) * 0.2)
  return [tick(note.start + pad), tick(note.end - pad)]
}

// Find sustained disagreement in the vowel, not the unpitched consonant.
// A vibrato alternates sign and is counted separately from a one-sided shift.
function assess(note: VocalNote, frames: Trace) {
  const [lo, hi] = center(note)
  const pitches: number[] = [],
    periods: number[] = []
  let n = 0,
    observed = 0,
    periodic = 0,
    near = 0,
    weight = 0,
    same = 0,
    conflict = 0,
    longest = 0,
    edges = 0,
    aligned = 0,
    clear = 0,
    sharp = 0,
    flat = 0,
    silent = 0,
    interior = 0,
    run = 0,
    reliable = 0,
    absent = 0,
    missing = 0,
    gap = 0
  for (let i = tick(note.start); i < tick(note.end); i++) {
    const f = frames[i]
    if (f?.yin !== undefined) {
      clear++
      if (f.yin - note.midi > 0.5) sharp++
      if (f.yin - note.midi < -0.5) flat++
    }
    const edge = i < lo || i >= hi
    if (edge) {
      edges++
      if (
        f &&
        ((f.weight >= 0.3 && Math.abs(f.pitch - note.midi) < 0.8) ||
          (f.yin !== undefined && Math.abs(f.yin - note.midi) < 0.65))
      )
        aligned++
      continue
    }
    n++
    // Distinguish a missing observation from a measured weak consonant.
    // Only the latter may be discounted near the edge of a stable vowel.
    absent = f ? 0 : absent + 1
    missing = Math.max(missing, absent)
    if (!f || f.weight < 0.28) {
      run = 0
      gap++
      silent = Math.max(silent, gap)
      conflict = 0
      continue
    }
    if (observed) interior = Math.max(interior, gap)
    gap = 0
    observed++
    weight += f.weight
    const d = f.pitch - note.midi
    const supported = f.yin !== undefined && Math.abs(f.yin - f.pitch) < 0.45
    run =
      f.yin !== undefined && supported && Math.abs(d) < 0.5 && Math.abs(f.yin - note.midi) < 0.5
        ? run + 1
        : 0
    reliable = Math.max(reliable, run)
    if (f.yin !== undefined) periods.push(f.yin)
    if (supported) periodic++
    if (f.weight >= 0.45 || supported) pitches.push(f.pitch)
    if (Math.abs(d) < 0.55) near++
    if (Math.abs(d) < 0.8) same++
    const sign = f.weight >= 0.55 && Math.abs(d) > 0.65 ? Math.sign(d) : 0
    conflict = sign === 0 ? 0 : sign === Math.sign(conflict) ? conflict + sign : sign
    longest = Math.max(longest, Math.abs(conflict))
  }
  const count = Math.max(n, 1)
  const mid = median(pitches),
    yin = median(periods)
  const d = Math.abs(mid - note.midi)
  const pitch = Number.isFinite(mid)
    ? unit(
        0.4 * unit((0.88 - d) / 0.55) +
          (0.35 * near) / Math.max(1, observed) +
          (0.25 * same) / Math.max(1, observed),
      )
    : 0
  const voice = unit((0.5 * observed + 0.4 * weight + 0.1 * periodic) / count)
  const timing = edges ? aligned / edges : 0
  return {
    mid,
    yin,
    n,
    observed,
    periodic,
    pitches,
    periods,
    missing,
    longest,
    // Release slides can dominate short notes. Require a directional
    // majority in the entire event with corroboration in the voiced core.
    dissent:
      clear >= 6 &&
      Math.max(sharp, flat) > 0.5 * clear &&
      (!Number.isFinite(yin) || Math.abs(yin - note.midi) > 0.35 || periodic < 0.4 * count),
    silent,
    interior,
    reliable,
    evidence: { pitch, timing, voice },
  }
}

type Evidence = ReturnType<typeof assess>

// GAME supplies the event. CREPE and a second measurement of the separated
// waveform must both support the same replacement over a sustained interval.
function correction(
  notes: readonly VocalNote[],
  i: number,
  a: Evidence,
  frames: Trace,
  repeat?: number,
) {
  const note = notes[i]
  const target = Math.round(a.mid)
  const delta = Math.abs(target - note.midi)
  if (
    (delta !== 1 && delta !== 12) ||
    !(target >= 0 && target <= 127) ||
    Math.round(a.yin) !== target ||
    a.n < 7 ||
    a.silent > 1 ||
    a.observed < 0.75 * a.n ||
    a.periodic < 0.4 * a.n ||
    (repeat !== undefined && repeat !== target)
  )
    return
  const corroborated = target === repeat
  if (delta === 12) {
    const left = notes[i - 1],
      right = notes[i + 1]
    if (
      !corroborated &&
      (!left ||
        !right ||
        note.start - left.end > 0.1 ||
        right.start - note.end > 0.1 ||
        Math.abs(left.midi - target) > 3 ||
        Math.abs(right.midi - target) > 3 ||
        note.end - note.start > 0.45)
    )
      return
  }
  const threshold = corroborated ? 0.55 : 0.65
  if (
    a.pitches.filter((p) => Math.abs(p - target) < 0.5).length < threshold * a.n ||
    a.periods.filter((p) => Math.abs(p - target) < 0.5).length < 0.65 * a.periods.length
  )
    return
  const [lo, hi] = center(note)
  let count = 0,
    run = 0,
    best = 0
  for (let j = lo; j < hi; j++) {
    const f = frames[j]
    if (
      f &&
      f.weight >= 0.45 &&
      f.yin !== undefined &&
      Math.abs(f.pitch - target) < 0.5 &&
      Math.abs(f.yin - target) < 0.5
    ) {
      count++
      best = Math.max(best, ++run)
    } else run = 0
  }
  if (count >= 0.4 * a.n && best >= Math.min(6, Math.ceil(0.5 * a.n))) return target
}

// Examine only adjoining attacks. Move a shared edge as a unit, never into
// a rest or across a gap, and keep both events even after a pitch correction.
function refineJoin(a: VocalNote, b: VocalNote, frames: Trace) {
  if (a.midi === b.midi || Math.abs(a.midi - b.midi) > 7 || Math.abs(a.end - b.start) > 1e-6) return
  const pivot = b.start
  const span = Math.min(0.095, (a.end - a.start) * 0.3, (b.end - b.start) * 0.3)
  let best = 1.15,
    cut = pivot
  for (const direction of [-1, 1]) {
    let gain = 0,
      hits = 0,
      confirmed = 0
    for (let j = tick(pivot) + (direction < 0 ? -1 : 0); ; j += direction) {
      const t = (j + direction * 0.5) / 100
      const f = frames[j]
      if (!f || Math.abs(t - pivot) > span || f.weight < 0.28) break
      const benefit = (p: number) =>
        direction * (Math.min(Math.abs(p - b.midi), 1.5) - Math.min(Math.abs(p - a.midi), 1.5))
      const favor = benefit(f.pitch)
      hits = favor > 0.15 ? hits + 1 : 0
      const y = f.yin === undefined ? 0 : benefit(f.yin)
      confirmed = y > 0.15 && favor > 0.15 ? confirmed + 1 : 0
      gain += f.weight * favor + 0.5 * y - 0.1
      if (gain > best && hits >= 3 && confirmed >= 2 && favor > 0) {
        best = gain
        cut = t
      }
    }
  }
  if (cut === pivot) return
  a.end = b.start = cut
  a.auto ??= 'timing'
  b.auto ??= 'timing'
}

function classify(note: VocalNote, a: Evidence, repeat?: number) {
  const { pitch, timing, voice } = a.evidence
  const sustained = a.longest >= Math.max(6, 0.23 * a.n)
  const gap = a.missing >= 2 || a.interior >= 6
  const weak = a.n < 4 || gap || voice < 0.48
  const contradicted =
    Number.isFinite(a.mid) && Math.abs(a.mid - note.midi) > 0.56 && a.pitches.length >= 0.5 * a.n
  const context = repeat === note.midi
  const vowel = a.reliable >= Math.max(7, 0.32 * a.n) && pitch >= 0.82 && voice >= 0.5
  // Gentle vibrato may leave the central band on both sides. Keep only
  // the common centre of the model trace and the measured periods.
  const centered =
    a.periodic >= 0.55 * a.n &&
    Math.abs(a.mid - note.midi) < 0.32 &&
    Math.abs(a.yin - note.midi) < 0.32 &&
    voice >= 0.7 &&
    pitch >= 0.68
  const stable =
    vowel ||
    (voice >= 0.65 &&
      pitch >= (context ? 0.7 : 0.72) &&
      (a.periodic >= 0.24 * a.n || (a.pitches.length >= 0.74 * a.n && pitch > 0.86)))
  const edge = timing < 0.45
  const high =
    sustained || contradicted || voice < 0.38 || a.missing >= 0.3 * a.n || note.review === 'backing'
  const check =
    weak ||
    a.dissent ||
    (!stable && !centered) ||
    // A moved cut can hide a prior conflict outside its new centre.
    (note.auto === 'timing' && note.review === 'pitch' && edge) ||
    (edge && pitch < 0.83 && !centered && !vowel) ||
    note.auto === 'octave' ||
    (repeat !== undefined && !context)
  note.risk = high ? 'high' : check ? 'check' : 'pass'
  note.evidence = a.evidence
  note.confidence = unit(voice * pitch * (0.85 + 0.15 * timing))
  if (note.review !== 'backing') {
    delete note.review
    if (sustained || contradicted || a.dissent) note.review = 'pitch'
    else if (check && !weak && edge && pitch >= 0.65) note.review = 'boundary'
  }
}

type Reviewed = { notes: VocalNote[]; beforeReview?: VocalNote[] }

// Only used for complete mixed-song runs with a separated 16 kHz lead.
// The undo snapshot is the actual first-pass melody, never reconstructed
// from a rounded score. Review annotations stay in this import session.
export async function recheckMix(
  original: VocalNote[],
  track: readonly Point[],
  lead: Float32Array,
  a4: number,
  signal: AbortSignal,
  mix?: Mix,
  estimate?: (notes: readonly VocalNote[]) => Promise<Rhythm>,
  observe?: (notes: readonly VocalNote[]) => void,
): Promise<Reviewed & { original?: Reviewed; rhythm?: Rhythm }> {
  signal.throwIfAborted()
  if (!original.length || !track.length || !lead.length) return { notes: original }
  const frames = await buildTrace(original, track, lead, a4, signal)
  signal.throwIfAborted()
  const support = repeatedPitches(original)
  const notes = original.map((note) => ({ ...note }))
  const facts = original.map((note) => assess(note, frames))
  for (let i = 0; i < notes.length; i++) {
    const note = notes[i]
    if ((note.confidence ?? 1) >= 0.65) continue
    const target = correction(original, i, facts[i], frames, support.get(i))
    if (target === undefined) continue
    note.auto = Math.abs(target - note.midi) === 12 ? 'octave' : 'pitch'
    note.midi = target
    facts[i] = assess(note, frames)
  }
  for (let i = 1; i < notes.length; i++) {
    const a = notes[i - 1],
      b = notes[i]
    if ((a.confidence ?? 1) >= 0.65 && (b.confidence ?? 1) >= 0.65) continue
    if (!(Math.abs(facts[i - 1].mid - a.midi) < 0.7 && Math.abs(facts[i].mid - b.midi) < 0.7)) continue
    refineJoin(a, b, frames)
  }
  for (let i = 0; i < notes.length; i++) {
    const note = notes[i]
    classify(note, note.auto ? assess(note, frames) : facts[i], support.get(i))
  }
  const detail = notes.some((n) => n.auto) ? { notes, beforeReview: original } : { notes }
  if (!mix) return detail

  // Complete the sparse period checks after freezing the detail result.
  await checkPeriods(notes, frames, lead, a4, signal, true)
  signal.throwIfAborted()
  // Establish the pulse before either pass can collapse a repeated syllable.
  let rhythm = await estimate?.(notes)
  signal.throwIfAborted()
  const grid = rhythm && pulse(rhythm)
  const protect = grid && ((time: number) => grid.strong(time) || attacked(lead, time))
  const fg = foregroundNotes(notes, frames, lead, mix, a4, protect)
  const main = traceMelody(fg, frames, lead, mix, a4)
  // Keep the original attack protected even if a 10 ms adjustment
  // takes it just outside the beat or reattack window.
  const anchors = protect && main.map((n) => protect(n.start))
  const repeats = followMelody(main, frames, protect)
  const guardMelody = melodyReviewer(frames, mix, a4)
  for (let i = 0; i < main.length; i++) {
    const n = main[i]
    classify(n, assess(n, frames), repeats.get(i))
    guardMelody(n, repeats.get(i))
  }
  observe?.(main)
  signal.throwIfAborted()
  const melody = rhythm
    ? await reduceMelody(
        main,
        frames,
        lead,
        mix,
        a4,
        rhythm,
        signal,
        (note, repeat) => {
          classify(note, assess(note, frames), repeat)
          guardMelody(note, repeat)
        },
        anchors,
      )
    : main
  // Keep the audio beat grid. Use the final melody for key inference
  // only when it gives stronger evidence than the mix and detail track.
  if (rhythm) {
    const key = estimateVocalKey(melody)
    if (key.keyConfidence > rhythm.keyConfidence) rhythm = { ...rhythm, ...key }
  }
  const changed = melody.length !== original.length || melody.some((n) => n.auto)
  return { notes: melody, beforeReview: changed ? original : undefined, original: detail, rhythm }
}
