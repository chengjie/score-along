import type { Mix } from './vocalDynamics'
import type { VocalNote } from './vocalImport'
import { periodCheck, vocalFocus } from './vocalFocus'
import { vocalYin } from './vocalYin'
import { warpedPhraseSupport } from './vocalWarp'
import { yieldAudioWork } from './vocalYield'

export type Witness = (ticks: number[]) => Promise<[number, number][]>
type Sample = Omit<ReturnType<ReturnType<typeof vocalFocus>>, 'silent'> & {
  tiny?: number
  period?: number
}
const tick = (t: number) => Math.ceil(t * 100 - 1e-6)
const near = (p: number | undefined, midi: number, band = 0.5) =>
  p !== undefined && Math.abs(p - midi) < band

function measure(frames: Sample[], target: number) {
  let core = 0,
    best = 0,
    opposed = 0,
    longest = 0,
    hits = 0,
    other = 0
  let models = 0,
    aligned = 0,
    stable = 0,
    peak = 0
  for (const f of frames) {
    const family = [f.short, f.long, f.focused, f.period].filter((p): p is number => p !== undefined)
    const shared = family.filter((p) => near(p, target)).length
    const supported = shared >= 2 && shared > family.length / 2
    // Missing evidence breaks a run. A competing sustained pitch anywhere,
    // including in the untrimmed attack or release, counts against the core.
    if (supported) hits++
    const dissent =
      !supported &&
      family.some((p) => !near(p, target) && family.filter((q) => near(q, p, 0.35)).length >= 2)
    if (dissent) other++
    opposed = dissent ? opposed + 1 : 0
    longest = Math.max(longest, opposed)
    core = supported ? core + 1 : 0
    best = Math.max(best, core)
    const clean = supported && near(f.focused, target) && near(f.mix, target)
    stable = clean ? stable + 1 : 0
    peak = Math.max(peak, stable)
    if (near(f.tiny, target)) {
      models++
      if (supported) aligned++
    }
  }
  const score = (key: keyof Sample) => {
    const values = frames.flatMap((f) => (f[key] === undefined ? [] : [f[key]!]))
    const hits = values.filter((p) => near(p, target)).length
    return { hits, count: values.length, margin: 2 * hits - values.length }
  }
  return {
    hits,
    other,
    best,
    longest,
    models,
    aligned,
    peak,
    mix: score('mix'),
    focus: score('focused'),
    short: score('short'),
    long: score('long'),
    period: score('period'),
    tiny: score('tiny'),
  }
}

function verdict(
  n: VocalNote,
  frames: Sample[],
  checkPeriod: ReturnType<typeof periodCheck>,
  repeat?: number,
): VocalNote {
  const s = measure(frames, n.midi)
  const size = frames.length
  const voice = n.evidence?.voice ?? 0
  const pitch = n.evidence?.pitch ?? 0
  // Correct a sustained semitone on the re-separated mix only when the
  // original pitch lacks a comparable landing. A correction stays pending.
  let candidate: number | undefined
  for (const target of [n.midi - 1, n.midi + 1]) {
    if (target < 0 || target > 127 || (repeat !== undefined && repeat !== target)) continue
    const t = measure(frames, target)
    const leading =
      t.peak >= Math.max(7, 0.16 * size, s.peak + 4) &&
      t.best >= 7 &&
      t.best > s.best &&
      t.aligned >= 3 &&
      t.short.hits > s.short.hits &&
      t.long.hits > s.long.hits &&
      t.focus.hits >= 1.5 * s.focus.hits &&
      t.mix.hits > s.mix.hits &&
      t.models >= 0.65 * s.models &&
      t.period.hits >= 0.5 * s.period.hits
    const sustained =
      t.aligned >= 4 &&
      t.aligned >= 2 * s.aligned &&
      t.best >= Math.max(8, size * 0.2, s.best * 1.5) &&
      t.models >= s.models &&
      t.period.hits > s.period.hits &&
      t.long.hits > s.long.hits &&
      t.short.hits > s.short.hits &&
      t.focus.hits > 1.5 * s.focus.hits &&
      t.mix.hits > s.mix.hits &&
      t.mix.hits >= 3
    if (leading || sustained) {
      if (candidate !== undefined) return n
      candidate = target
    }
  }
  if (candidate !== undefined) return { ...n, midi: candidate, auto: 'pitch', review: 'pitch' }
  if (repeat !== undefined && repeat !== n.midi) return n
  if (n.risk !== 'check' || voice < 0.45 || s.models < 2 || size < 16) return n
  const periods = checkPeriod(n)
  if (periods.opposed) return n

  // Locate a sustained vowel without assuming that it sits in the middle.
  // Compare the observed plateaus, even when the onset is a slide or there
  // are only two resolvable shared partials during a breathy release.
  let run = 0,
    longest = 0,
    joined = 0,
    votes = 0,
    conflicts = 0,
    alternate = 0
  let periodic = 0,
    split = 0
  for (const f of frames) {
    const center = f.focused ?? f.pair
    const aligned =
      near(center, n.midi) && (near(f.period, n.midi) || near(f.long, n.midi) || near(f.short, n.midi))
    run = aligned ? run + 1 : 0
    longest = Math.max(longest, run)
    if (aligned && near(f.tiny, n.midi)) joined++
    if (near(f.tiny, n.midi) && near(f.period, n.midi)) periodic++
    if (f.tiny !== undefined && near(f.period, f.tiny, 0.35) && !near(f.tiny, n.midi)) split++
    if (f.mix !== undefined && near(f.period, f.mix, 0.4)) {
      if (near(f.mix, n.midi)) votes++
      else conflicts++
    }
    if (center !== undefined && near(f.tiny, center, 0.4) && !near(center, n.midi)) alternate++
  }
  const centered = (key: keyof Sample) => {
    const values = frames
      .flatMap((f) => (f[key] === undefined ? [] : [f[key]! - n.midi]))
      .sort((a, b) => a - b)
    const last = values.length - 1
    return last >= 4 && Math.abs((values[last >> 1] + values[(last + 1) >> 1]) / 2) < 0.45
  }
  const upward = frames.filter((f) => f.period !== undefined && f.period - n.midi > 0.5).length
  const downward = s.period.count - s.period.hits - upward
  const balanced = Math.min(upward, downward) >= Math.max(3, 0.25 * Math.max(upward, downward))
  const vibrato =
    balanced &&
    s.best >= 5 &&
    s.longest <= 1.2 * s.best &&
    s.aligned >= 3 &&
    centered('period') &&
    centered('tiny') &&
    (centered('focused') || centered('long')) &&
    (repeat === n.midi || (s.best >= 8 && longest >= 6) || (s.period.margin >= 0 && s.best > s.longest))
  // A shifted cut can hide a short, conflicting attack. Even a persuasive
  // vowel cannot overrule an ambiguous landing on the original stereo.
  if (
    n.auto === 'timing' &&
    n.review === 'pitch' &&
    (size < 20 || (conflicts >= 4 && votes < 1.5 * conflicts))
  )
    return n
  // A short unambiguous core supported by the original mix, the model
  // and a separate uninterrupted run of periods even on a soft attack.
  const soft =
    periods.stable &&
    s.best >= 5 &&
    s.longest * 2 < s.best &&
    s.peak >= 5 &&
    joined >= 2 &&
    votes >= 4 &&
    conflicts === 0 &&
    alternate < joined
  if (!soft && (s.models < 3 || (s.best < 5 && s.mix.margin < 0 && s.mix.count >= 8))) return n
  if (!vibrato && ((conflicts >= 5 && conflicts > votes) || (split > periodic * 1.5 && split >= 5)))
    return n
  const harmonic =
    s.peak >= 7 &&
    s.best > s.longest &&
    s.hits >= s.other &&
    s.period.margin >= -0.2 * s.period.count &&
    joined >= 3
  const vowel =
    longest >= 5 &&
    joined >= 3 &&
    s.focus.margin >= 0 &&
    s.best >= 5 &&
    s.hits >= s.other &&
    pitch >= 0.6 &&
    ((s.tiny.margin >= 0 && s.period.margin >= 0 && s.longest < s.best) ||
      (votes >= 6 &&
        votes >= 2 * conflicts &&
        joined > alternate &&
        periodic >= 4 &&
        split <= 1.2 * periodic))
  const resonant =
    longest >= 5 &&
    joined >= 3 &&
    joined > alternate &&
    periodic >= 3 &&
    s.period.margin > 0 &&
    ((periodic > split && s.tiny.margin > 0) ||
      (alternate === 0 && conflicts === 0 && pitch >= 0.65 && s.tiny.margin >= 0))
  const repeated =
    repeat === n.midi &&
    s.longest < s.best &&
    longest >= 5 &&
    centered('tiny') &&
    centered('period') &&
    joined >= 3
  const sustained =
    periods.stable &&
    longest >= 6 &&
    joined >= 4 &&
    periodic >= 6 &&
    periodic > split &&
    s.best >= 6 &&
    s.longest < 1.25 * s.best &&
    votes >= 4 &&
    votes >= 2 * conflicts
  if (!harmonic && !vowel && !resonant && !repeated && !vibrato && !sustained && !soft) return n
  const result: VocalNote = { ...n, risk: 'pass' }
  delete result.review
  return result
}

// Re-grade the final events, never the source of an alignment already used
// as evidence. Keep all times, rests, beats and the detail track immutable.
export async function confirmMelody(
  notes: readonly VocalNote[],
  lead: Float32Array,
  mix: Mix,
  a4: number,
  signal: AbortSignal,
  witness: Witness,
) {
  signal.throwIfAborted()
  const out = notes.slice()
  const events = notes.flatMap((n, i) =>
    (n.risk === 'check' || n.risk === 'high') &&
    n.review !== 'backing' &&
    n.auto !== 'octave' &&
    n.end - n.start >= 0.12 &&
    n.start >= 0 &&
    n.end <= lead.length / 16000 + 1e-6 &&
    !('reviewed' in n && n.reviewed)
      ? [i]
      : [],
  )
  if (!events.length) return out
  const warp = warpedPhraseSupport(notes)
  const extract = vocalFocus(lead, mix, a4)
  const checkPeriod = periodCheck(lead, a4)
  const ticks: number[] = []
  for (const i of events) {
    for (let t = tick(notes[i].start) | 1; t < tick(notes[i].end); t += 2) ticks.push(t)
  }
  const predictions = new Map<number, number>()
  for (let j = 0; j < ticks.length; j += 1024) {
    const batch = ticks.slice(j, j + 1024)
    signal.throwIfAborted()
    const rows = await witness(batch)
    signal.throwIfAborted()
    if (rows.length !== batch.length) return out
    for (let k = 0; k < batch.length; k++) {
      const [hz, confidence] = rows[k]
      if (hz >= 70 && hz <= 1100 && confidence >= 0.45 && confidence <= 1)
        predictions.set(batch[k], 69 + 12 * Math.log2(hz / a4))
    }
  }
  let last = performance.now()
  for (const i of events) {
    const n = notes[i]
    const frames: Sample[] = []
    let gap = 0
    for (let t = tick(n.start); t < tick(n.end); t++) {
      if (t % 16 === 0 && performance.now() - last > 12) {
        await yieldAudioWork()
        signal.throwIfAborted()
        last = performance.now()
      }
      const { silent, ...peaks } = extract(t)
      if (silent) {
        gap++
        frames.push({})
        continue
      }
      // A true break inside an event may be another attack. Do not clear
      // it based only on evidence from the louder side of the break.
      if (gap >= 4 && gap < frames.length) break
      gap = 0
      const y = vocalYin(lead, t / 100, a4)
      frames.push({
        ...peaks,
        tiny: predictions.get(t),
        period: y && y.clarity >= 0.82 ? y.midi : undefined,
      })
    }
    if (frames.length === tick(n.end) - tick(n.start))
      out[i] = verdict(n, frames, checkPeriod, warp.get(i))
  }
  return out
}
