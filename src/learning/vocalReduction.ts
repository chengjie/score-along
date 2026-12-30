import { yieldAudioWork } from './vocalYield'
import { levels, type Mix } from './vocalDynamics'
import { centeredHarmonics } from './vocalHarmonics'
import type { VocalNote } from './vocalImport'
import { joint, support, type Frames } from './vocalMelody'
import { vocalSpectrum } from './vocalSpectrum'
import { phraseSupport } from './vocalPhraseSupport'
import type { Rhythm } from './vocalRhythm'

type Grade = (n: VocalNote, repeat?: number) => void
const tick = (s: number) => Math.ceil(s * 100 - 1e-6)
const duration = (n: VocalNote) => n.end - n.start
const tied = (a: VocalNote, b: VocalNote) => Math.abs(a.end - b.start) < 1e-6
const protectedNote = (n: VocalNote) => n.auto === 'octave' || n.review === 'backing'

export function pulse(rhythm: Rhythm) {
  const { bpm, meter, confidence, downbeat } = rhythm
  const beat = (meter === '6/8' ? 90 : 60) / bpm
  const interval = meter === '4/4' ? 2 : meter === '3/4' ? 3 : meter === '6/8' ? 1 : 2
  return {
    beat,
    strong(time: number) {
      if (confidence < 0.35) return false
      const period = interval * beat
      const t = time - downbeat
      return Math.abs(t - Math.round(t / period) * period) <= Math.min(0.06, beat / 4) + 1e-6
    },
  }
}

// Listen for a fresh syllable even if pitch is constant. Test the full
// signal and its first difference over consecutive 30 ms windows. A brief
// silent hole may disappear in the coarser 20 ms RMS trace.
export function attacked(lead: Float32Array, time: number) {
  const at = Math.round(time * 100)
  if (at < 6 || (at + 6) * 160 > lead.length) return true
  const power: number[] = [],
    high: number[] = []
  for (let j = at - 6; j < at + 6; j++) {
    let e = 0,
      h = 0
    for (let i = j * 160; i < (j + 1) * 160; i++) {
      e += lead[i] ** 2
      h += (lead[i] - (lead[i - 1] ?? 0)) ** 2
    }
    if (e < 1.6e-6) return true
    power.push(Math.sqrt(e))
    high.push(Math.sqrt(h))
  }
  const group = (v: number[], i: number) => v[i] + v[i + 1] + v[i + 2]
  for (let j = 3; j <= 9; j++) {
    if (group(power, j) > 2.25 * group(power, j - 3) && group(high, j) > 1.9 * group(high, j - 3))
      return true
  }
  return false
}

// Resolve a semitone only with a matching independent verse AND sustained
// simultaneous agreement of the neural track and measured periods. An
// intentional change with its own stable plateau must win over repetition.
function tune(n: VocalNote, repeat: number | undefined, frames: Frames) {
  if (repeat === undefined || n.risk === 'pass' || protectedNote(n) || Math.abs(n.midi - repeat) !== 1)
    return
  const source = support(n, frames),
    target = support(n, frames, repeat)
  if (
    source.missing ||
    source.silent >= 3 ||
    source.best >= 6 ||
    target.best < 7 ||
    target.count < 0.55 * target.size ||
    target.hits < 0.65 * target.count ||
    target.center < 0.65 * target.inner ||
    target.close < 0.5 * target.count ||
    Math.abs(target.offset) > 0.3
  )
    return
  n.midi = repeat
  n.auto = 'pitch'
}

// A very short approach or release may have been scored as a separate
// semitone. Fold it only toward a pitch already heard throughout the
// fragment. Preserve deliberate pickups, repeated attacks and pitch steps.
function canFold(short: VocalNote, long: VocalNote, frames: Frames, beat: number) {
  if (
    duration(short) > Math.min(0.2, beat * 0.25) ||
    duration(short) > 0.6 * duration(long) ||
    Math.abs(short.midi - long.midi) > 2 ||
    short.risk === 'pass' ||
    long.risk !== 'pass'
  )
    return false
  const s = support(short, frames),
    target = support(short, frames, long.midi)
  return (
    s.best < 5 &&
    !s.missing &&
    !s.silent &&
    target.best >= 5 &&
    target.hits >= 0.55 * s.size &&
    target.center >= 0.6 * target.inner
  )
}

// Examine both sides of the boundary on the separated voice. A dip followed
// by a new attack, a break in periodicity or a missing frame rules out a tie.
function legato(a: VocalNote, b: VocalNote, frames: Frames, rms: Float32Array) {
  if (!tied(a, b) || protectedNote(a) || protectedNote(b)) return false
  const cut = tick(b.start),
    k = Math.round(50 * b.start)
  const before = Math.max(...rms.subarray(Math.max(0, k - 5), k - 1))
  const after = Math.max(...rms.subarray(k + 1, k + 5))
  const low = Math.min(...rms.subarray(Math.max(0, k - 2), k + 2))
  if (
    k < 5 ||
    k + 5 > rms.length ||
    !(low > 0.001 && low > 0.32 * Math.min(before, after)) ||
    after > 3 * before
  )
    return false
  let left = 0,
    right = 0,
    weak = 0,
    near = 0
  for (let j = cut - 5; j < cut + 5; j++) {
    const f = frames[j]
    if (!f || (f.weight <= 0 && Math.abs(j - cut) <= 1)) return false
    if (f.weight < 0.25 && ++weak > 3) return false
    if (f.weight >= 0.28 && Math.abs(f.pitch - a.midi) < 0.95) near++
    const p = joint(f)
    if (p === undefined) continue
    if (Math.min(Math.abs(p - a.midi), Math.abs(p - b.midi)) > 1.05) return false
    if (j < cut) left++
    else right++
  }
  return (left >= 2 && right >= 2) || (near >= 6 && left + right >= 4)
}

// Check a shorter window for same-pitch ties in dense passages. Weak
// evidence outside this window is common at the edges of fast syllables.
// Require an actual pitch trace on both sides, and reject a third landing.
function sustainedTie(a: VocalNote, b: VocalNote, frames: Frames, rms: Float32Array, beat: number) {
  if (a.midi !== b.midi || !tied(a, b) || protectedNote(a) || protectedNote(b)) return false
  const cut = tick(b.start),
    k = Math.round(50 * b.start)
  const width = Math.min(5, Math.max(2, Math.round(Math.min(beat, duration(a), duration(b)) * 10)))
  if (k < 5 || k + 5 > rms.length || duration(a) < 0.07 || duration(b) < 0.07) return false
  const level = Math.min(
    Math.max(...rms.subarray(k - 5, k - 1)),
    Math.max(...rms.subarray(k + 1, k + 5)),
  )
  const low = Math.min(...rms.subarray(k - 2, k + 2))
  if (!(low > 0.001 && low > 0.32 * level)) return false
  let close = 0,
    evidence = 0,
    drift = 0,
    outliers = 0
  for (let i = cut - width; i < cut + width; i++) {
    const f = frames[i]
    if (!f || (f.weight <= 0 && Math.abs(i - cut) <= 1)) return false
    const p = joint(f)
    const d = Math.abs((p ?? f.pitch) - b.midi)
    if (f.weight >= 0.2 && d < 1.45) close++
    if (p !== undefined && d < 1) evidence++
    drift = p !== undefined && d >= 0.55 ? drift + 1 : 0
    if (drift >= 5 || (f.weight >= 0.35 && d > 1.5 && Math.abs(i - cut) <= 1 && ++outliers > 1))
      return false
  }
  const edgeNoise = outliers > 0 || close < Math.ceil(1.4 * width)
  if (edgeNoise) {
    if (
      evidence < width ||
      close <= width ||
      duration(a) < 0.2 ||
      duration(b) < 0.2 ||
      low < 0.6 * level
    )
      return false
  } else if (evidence < 2 && close < 2 * width) return false
  return [a, b].every((n) => {
    const s = support(n, frames)
    if (edgeNoise) return s.best >= 8 && s.hits >= 0.7 * s.count
    return s.best >= 3 || (s.hits >= 2 && s.hits * 2 >= s.count)
  })
}

function hasLanding(
  a: VocalNote,
  b: VocalNote,
  frames: Frames,
  spectrum: ReturnType<typeof vocalSpectrum>,
) {
  if (a.midi !== b.midi) return false
  const cut = tick(b.start)
  // A real ornament may be longer than the short joining window.
  let run = 0,
    peaks = 0,
    target = NaN
  for (let i = Math.max(tick(a.start), cut - 8); i < Math.min(tick(b.end), cut + 8); i++) {
    const pitch = Math.round(joint(frames[i]) ?? NaN)
    if (pitch !== target || pitch === a.midi) {
      run = peaks = 0
      target = pitch
    }
    if (!Number.isFinite(pitch) || pitch === a.midi) continue
    run++
    if (Math.abs((spectrum(i)?.pitch ?? NaN) - pitch) < 0.5) peaks++
    if (run >= 7 && peaks >= 4) return true
  }
  return false
}

// A short semitone before a sustained vowel can disappear even in a
// high-confidence event. Require a real plateau in the joint trace and
// independent harmonic support in both the lead and the original mix.
function pickup(
  n: VocalNote,
  frames: Frames,
  beat: number,
  spectrum: ReturnType<typeof vocalSpectrum>,
  harmonics: ReturnType<typeof centeredHarmonics>,
) {
  if (protectedNote(n) || duration(n) < 0.22) return
  const start = tick(n.start),
    end = tick(n.end)
  let i = start
  while (i < start + 5 && Math.abs(Math.round(joint(frames[i]) ?? NaN) - n.midi) !== 1) i++
  if (i === start + 5) return
  const target = Math.round(joint(frames[i])!)
  const begin = i
  while (i < end && Math.round(joint(frames[i]) ?? NaN) === target) i++
  const length = i - begin
  if (length < 8 || i - start < Math.min(12, beat * 20) || end - i < 12) return
  const cut = (i - 0.5) / 100
  const step: VocalNote = { start: n.start, end: cut, midi: target, auto: 'pitch' }
  const tail = { ...n, start: cut }
  const first = support(step, frames),
    last = support(tail, frames)
  if (
    first.missing ||
    first.silent ||
    last.missing ||
    last.silent >= 6 ||
    last.best < 9 ||
    last.hits < 0.62 * last.count ||
    Math.abs(first.offset) > 0.4 ||
    Math.abs(target + first.offset - n.midi - last.offset) < 0.65 ||
    support(tail, frames, target).best >= 4
  )
    return
  let isolated = 0,
    original = 0,
    measured = 0,
    centered = 0,
    simultaneous = 0
  for (let t = begin; t < i; t++) {
    const peak = spectrum(t)
    if (peak) measured++
    const agrees = peak && Math.abs(peak.pitch - target) < 0.5
    if (agrees) isolated++
    if (t % 2) {
      const mix = harmonics(t >> 1)
      if (!mix || mix.centered <= 0.8) continue
      centered++
      if (Math.abs(mix.pitch - target) < 0.5) {
        original++
        if (agrees) simultaneous++
      }
    }
  }
  if (
    isolated < 4 ||
    original < 3 ||
    isolated * 2 <= measured ||
    original * 2 < centered ||
    simultaneous < 2
  )
    return
  n.start = cut
  n.auto ??= 'timing'
  return step
}

// An abrupt step may fall between the estimated cut and its nearest
// 10 ms measurement. Move just one frame if both plateaus are unbroken.
function refineStep(
  a: VocalNote,
  b: VocalNote,
  frames: Frames,
  spectrum: ReturnType<typeof vocalSpectrum>,
) {
  if (duration(a) < 0.12 || duration(b) < 0.12) return
  for (const direction of [-1, 1]) {
    const [from, to] = direction > 0 ? [b, a] : [a, b]
    const t = tick(b.start) - (direction < 0 ? 1 : 0)
    const matches = (j: number, p: number) => Math.abs((joint(frames[j]) ?? NaN) - p) < 0.5
    if (!matches(t, to.midi)) continue
    let stable = true
    for (let j = 1; j <= 5; j++) {
      if (!matches(t - j * direction, to.midi) || !matches(t + j * direction, from.midi)) {
        stable = false
        break
      }
    }
    const peak = stable && spectrum(t)
    if (peak && Math.abs(peak.pitch - to.midi) < 0.5) return (t + direction * 0.5) / 100
  }
}

// Work on uninterrupted steps only. A long slide can put a few frames of
// the old pitch beyond the attack. Require two voiced centres and a real
// transition, never push a shared boundary past an intervening silence.
function settle(
  a: VocalNote,
  b: VocalNote,
  frames: Frames,
  rms: Float32Array,
  beat: number,
  strong: boolean,
  lead: Float32Array,
  spectrum: ReturnType<typeof vocalSpectrum>,
) {
  if (
    !tied(a, b) ||
    protectedNote(a) ||
    protectedNote(b) ||
    a.midi === b.midi ||
    Math.abs(a.midi - b.midi) > 5
  )
    return
  const cut = tick(b.start)
  let choice = b.start,
    best = 2
  for (const dir of [-1, 1]) {
    const [from, to] = dir === 1 ? [b, a] : [a, b]
    const width = Math.min(beat * 0.25, duration(from) * 0.45, 0.2)
    let score = 0,
      run = 0,
      weak = 0
    for (let j = 0; j < width * 100; j++) {
      const i = dir === 1 ? cut + j : cut - 1 - j,
        f = frames[i]
      if (!f || (f.weight < 0.25 && ++weak > 2)) break
      const p = joint(f)
      const d = p ?? f.pitch
      const gain = Math.min(1.3, Math.abs(d - from.midi)) - Math.min(1.3, Math.abs(d - to.midi))
      score += gain * (p !== undefined ? 1 : 0.4 * f.weight) - 0.08
      run = f.weight > 0.3 && gain > 0.2 && Math.abs(d - to.midi) < 0.65 ? run + 1 : 0
      if (score > best && run >= 3 && p !== undefined) {
        choice = (i + dir * 0.5) / 100
        best = score
      }
    }
  }
  if (choice === b.start && !strong) choice = refineStep(a, b, frames, spectrum) ?? choice
  if (choice === b.start) return
  const candidates = [
    { ...a, end: choice },
    { ...b, start: choice },
  ]
  if (candidates.some((n) => duration(n) < 0.09 || support(n, frames).best < 5)) return
  // A late pitch change after a fresh attack is a second landing.
  // Preserve the attack at its original time instead of dragging the beat.
  if (Math.abs(choice - b.start) > 0.05) {
    const lo = Math.min(choice, b.start),
      hi = Math.max(choice, b.start)
    const moved: VocalNote = {
      start: lo,
      end: hi,
      midi: choice > b.start ? a.midi : b.midi,
      auto: 'pitch',
    }
    const s = support(moved, frames)
    if (duration(moved) < 0.1 || s.missing || s.best < 8 || s.hits < 0.55 * s.size || s.conflict >= 4)
      return
    for (let i = tick(lo); i < tick(hi); i++) if (!(rms[i >> 1] > 0.001)) return
    const kept = choice > b.start ? b : a
    if (choice > b.start) b.start = choice
    else a.end = choice
    kept.auto ??= 'timing'
    return moved
  }
  if (strong || !legato(a, b, frames, rms) || attacked(lead, b.start)) return
  a.end = b.start = choice
  a.auto ??= 'timing'
  b.auto ??= 'timing'
}

// The spectrum must substantiate a voiced core, not just a single
// matching peak. Count contradictory estimates even when CREPE disagrees.
function verifiedCore(
  n: VocalNote,
  frames: Frames,
  s: ReturnType<typeof support>,
  spectrum: ReturnType<typeof vocalSpectrum>,
  repeat: boolean,
  aligned: boolean,
) {
  if (
    n.risk !== 'check' ||
    s.missing ||
    s.silent >= 6 ||
    s.best < 5 ||
    s.count < 0.35 * s.size ||
    s.hits < 0.45 * s.count ||
    s.conflict > s.best + 1 ||
    Math.abs(s.offset) > (repeat ? 0.58 : 0.46) ||
    (n.evidence?.voice ?? 0) < 0.6
  )
    return false
  let run = 0,
    best = 0,
    seen = 0,
    hits = 0,
    total = 0,
    other = 0,
    opposed = 0
  for (let t = tick(n.start); t < tick(n.end); t++) {
    const x = spectrum(t)
    if (!x) {
      run = other = 0
      continue
    }
    seen++
    const d = x.pitch - n.midi
    total += Math.max(-1, Math.min(1, d))
    const f = frames[t]
    const close = Math.abs(d) < 0.5 && f && f.weight >= 0.25 && Math.abs(x.pitch - f.pitch) < 0.45
    if (close) hits++
    run = close ? run + 1 : 0
    best = Math.max(best, run)
    other = Math.abs(d) > 0.65 ? other + 1 : 0
    opposed = Math.max(opposed, other)
  }
  if (
    aligned &&
    best >= 2 &&
    hits === seen &&
    s.best >= 8 &&
    s.hits >= 0.6 * s.count &&
    s.conflict <= 0.5 * s.best
  )
    return true
  if (opposed >= 5 || seen < 4 || best < 4 || hits < 0.55 * seen || Math.abs(total / seen) > 0.4)
    return false
  const stable = hits >= 0.7 * seen && s.hits >= 0.55 * s.count && s.conflict < s.best
  const centered =
    s.best >= 8 &&
    Math.abs(s.offset) < 0.35 &&
    Math.abs(total / seen) < 0.32 &&
    s.conflict <= 10 &&
    s.hits >= 0.5 * s.count
  return stable || centered || (repeat && hits === seen && s.conflict < s.best)
}

// Check doubtful passages on the original mix as well. Do this per source
// event, before joining anything, to avoid hiding dissent in a longer note.
function localReview(
  frames: Frames,
  harmonics: ReturnType<typeof centeredHarmonics>,
  spectrum: ReturnType<typeof vocalSpectrum>,
) {
  return (n: VocalNote, repeat?: number) => {
    if (protectedNote(n)) return
    const s = support(n, frames)
    if (n.risk === 'pass' && s.hits > 0.7 * s.count && s.conflict < 7) return
    let total = 0,
      hits = 0
    for (let i = tick(n.start) | 1; i < tick(n.end); i += 2) {
      const p = joint(frames[i])
      if (p === undefined) continue
      const h = harmonics(i >> 1)
      if (!h || h.centered < 0.86 || Math.abs(h.pitch - p) > 0.4) continue
      total++
      if (Math.abs(h.pitch - n.midi) < 0.5) hits++
    }
    const opposite = total >= 5 && hits < 0.33 * total && s.hits <= 0.6 * s.count
    const divided =
      s.count >= 8 &&
      s.hits <= 0.55 * s.count &&
      Math.abs(s.offset) > 0.35 &&
      s.conflict >= 4 &&
      hits * 2 <= total &&
      total >= 4
    if (opposite || divided || (repeat !== undefined && repeat !== n.midi)) {
      if (n.risk === 'pass') n.risk = 'check'
      n.review = 'pitch'
      return
    }
    if (
      n.risk === 'pass' ||
      s.missing ||
      s.count < 0.35 * s.size ||
      s.best < 5 ||
      (n.evidence?.voice ?? 0) < 0.45
    )
      return
    const aligned = total >= 4 && hits >= 0.7 * total
    const sustained = s.center >= 0.6 * s.inner && s.best >= 0.22 * s.size && s.conflict < s.best
    const median = Math.abs(s.offset)
    // Check the centre and dispersion of the voiced core independently of
    // how many frames a wide oscillation spends outside ±50 cents.
    const track: number[] = []
    for (let i = tick(n.start); i < tick(n.end); i++) {
      const p = joint(frames[i])
      if (p !== undefined) track.push(p - n.midi)
    }
    const core = track.slice(Math.floor(track.length * 0.15), Math.ceil(track.length * 0.85))
    const mean = core.reduce((sum, p) => sum + p, 0) / core.length
    const width = core.reduce((sum, p) => sum + Math.abs(p - mean), 0) / core.length
    const stable = Math.abs(mean) < 0.32 && width < 0.45 && s.center >= 0.55 * s.inner
    const centered = Math.abs(mean) < 0.24 && median < 0.32 && width < 0.75
    const consonant = s.silent < 0.25 * s.size || (aligned && s.best >= 10)
    // A confirmed landing after an uncertain slide still needs inspection.
    // Only the priority changes. A long gap or sustained bias stays urgent.
    if (n.risk === 'high') {
      if (
        s.best >= 8 &&
        s.silent < 4 &&
        (aligned || (median < 0.4 && s.center >= 0.6 * s.inner)) &&
        s.conflict <= 1.1 * s.best
      )
        n.risk = 'check'
      return
    }
    if (!consonant || (total >= 4 && hits * 2 < total)) return
    const vibrato =
      s.silent < 2 &&
      median < 0.32 &&
      Math.abs(mean) < 0.3 &&
      s.above + s.below >= 0.3 * s.count &&
      Math.min(s.above, s.below) >= 0.1 * s.count &&
      s.conflict <= Math.min(10, Math.max(6, 0.2 * s.size)) &&
      s.best >= 6 &&
      width < 0.84
    const vowel =
      aligned &&
      s.hits >= 0.5 * s.count &&
      s.best >= 0.3 * s.size &&
      s.conflict < s.best &&
      median < 0.42
    const supportedCore =
      s.center >= 0.5 * s.inner &&
      s.best >= 0.25 * s.size &&
      s.conflict < s.best &&
      Math.abs(mean) < 0.35 &&
      ((hits >= 0.6 * total && total >= 3) || repeat === n.midi)
    if (
      ((aligned || repeat === n.midi) && (stable || sustained || centered)) ||
      verifiedCore(n, frames, s, spectrum, n.midi === repeat, hits === total && total >= 3) ||
      vowel ||
      supportedCore ||
      vibrato ||
      (stable && s.best >= 0.3 * s.size && s.hits > 0.55 * s.count && median < 0.4)
    ) {
      n.risk = 'pass'
      delete n.review
    }
  }
}

function inheritRisk(n: VocalNote, source: VocalNote) {
  if (source.risk === 'high' || (source.risk === 'check' && n.risk === 'pass')) {
    n.risk = source.risk
    n.review = source.review
  }
}

// Preserve the outer span and recompute evidence, then retain the risk of
// each constituent. Do not turn repeated independent attacks into one note.
export async function reduceMelody(
  notes: readonly VocalNote[],
  frames: Frames,
  lead: Float32Array,
  mix: Mix,
  a4: number,
  rhythm: Rhythm,
  signal: AbortSignal,
  grade: Grade,
  anchors?: readonly boolean[],
) {
  signal.throwIfAborted()
  const events = notes.map((n) => ({ ...n }))
  const repeats = phraseSupport(notes)
  const rms = levels(lead, 16000)
  const { beat, strong } = pulse(rhythm)
  const harmonics = centeredHarmonics(mix, 44100, a4),
    spectrum = vocalSpectrum(lead, a4)
  const review = localReview(frames, harmonics, spectrum)
  for (let i = 0; i < events.length; i++) tune(events[i], repeats.get(i), frames)
  const extra = new Map<number, VocalNote>()
  for (let i = 1; i < events.length && events.length + extra.size < 5000; i++) {
    const changed = settle(
      events[i - 1],
      events[i],
      frames,
      rms,
      beat,
      !!anchors?.[i] || strong(events[i].start),
      lead,
      spectrum,
    )
    if (changed) extra.set(i, changed)
  }
  const out: VocalNote[] = []
  let last = performance.now()
  for (let i = 0; i < events.length; i++) {
    if (performance.now() - last > 12) {
      await yieldAudioWork()
      signal.throwIfAborted()
      last = performance.now()
    }
    const n = events[i],
      orig = notes[i]
    if (!extra.has(i) && !extra.has(i + 1) && events.length + extra.size < 5000) {
      const first = pickup(n, frames, beat, spectrum, harmonics)
      if (first) extra.set(i, first)
    }
    if (n.midi !== orig.midi || n.start !== orig.start || n.end !== orig.end) grade(n, repeats.get(i))
    review(n, repeats.get(i))
    const step = extra.get(i)
    if (step) {
      grade(step)
      review(step)
      out.push(step, n)
      continue
    }
    const a = out.at(-1)
    if (
      a &&
      !anchors?.[i] &&
      !strong(n.start) &&
      n.end - a.start < beat * 3 &&
      (legato(a, n, frames, rms) || sustainedTie(a, n, frames, rms, beat)) &&
      !hasLanding(a, n, frames, spectrum) &&
      !attacked(lead, n.start)
    ) {
      let midi = a.midi
      if (a.midi !== n.midi) {
        if (i > 1 && tied(events[i - 2], a) && !strong(a.start) && canFold(a, n, frames, beat))
          midi = n.midi
        else if (!events[i + 1] || !tied(n, events[i + 1]) || !canFold(n, a, frames, beat)) {
          out.push(n)
          continue
        }
      }
      const merged: VocalNote = {
        start: a.start,
        end: n.end,
        midi,
        auto: a.midi === n.midi ? 'timing' : 'pitch',
      }
      grade(merged)
      inheritRisk(merged, a)
      inheritRisk(merged, n)
      out[out.length - 1] = merged
    } else out.push(n)
  }
  return out
}
