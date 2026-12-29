import { tr } from '../i18n'
import { startsMeasure } from './paperRows'
import { figureRhythm, pitchName } from './notation'
import { slurStart, slurStop, writtenPitch, type Step } from './score'

// Use the same endpoints for both layers. -1 and row.length refer to the
// left and right edges of the system when the other note is off the page.
type Arc = { from: number; to: number }
export function staffArcs(row: readonly Step[]) {
  const ties: Arc[] = []
  const slurs: Arc[] = []
  let start: number | undefined
  for (const [i, step] of row.entries()) {
    if (step.tieIn) ties.push({ from: i - 1, to: i })
    if (i === row.length - 1 && step.tieOut) ties.push({ from: i, to: i + 1 })

    if (!i && (step.slur === '连奏' || slurStop(step.slur))) start = -1
    if (slurStop(step.slur) && start !== undefined) {
      slurs.push({ from: start, to: i })
      start = undefined
    }
    if (slurStart(step.slur)) start = i
  }
  if (start !== undefined) slurs.push({ from: start, to: row.length })
  return { ties, slurs }
}

type Head = { key: string; accidental?: string }
type Spelling = {
  heads: Head[]
  main: number
  cancel?: number
  continued: boolean
  continues: boolean
}

export function sameMeasure(a: Step | undefined, b: Step | undefined) {
  return !!a && !!b && a.bar === b.bar && b.offset > a.offset
}

function pitchHeads(s: Step) {
  if (s.midi === null) return []
  return [s.midi, ...(s.chord ?? [])]
    .map((m, index) => {
      const name = index ? s.chordNames?.[index - 1] : s.name
      const pitch = writtenPitch(m, name ?? pitchName(m, s.fifths))
      const line = pitch.octave * 7 + 'CDEFGAB'.indexOf(pitch.step)
      return { ...pitch, index, line }
    })
    .sort((a, b) => a.line - b.line || a.alter - b.alter)
}

// The first rendered note may be partway through a measure. Replay only
// that measure's prefix, without depending on any previously mounted row.
export function staffSpellings(steps: readonly Step[], first: number, end: number, isolated = false) {
  const result: Spelling[] = []
  const state = new Map<number, number>()
  let start = first
  while (start > 0 && sameMeasure(steps[start - 1], steps[start])) start--
  for (let i = start; i < end; i++) {
    const s = steps[i]
    const prev = steps[i - 1]
    const continued = sameMeasure(prev, s)
    const fifths = isolated ? 0 : (s.fifths ?? 0)
    const before = prev?.fifths ?? 0
    if (!continued || fifths !== before) state.clear()
    const signature = (fifths < 0 ? 'BEADGCF' : 'FCGDAEB').slice(0, Math.abs(fifths))
    const pitches = pitchHeads(s)
    const tied = s.tieIn && prev?.tieOut ? pitchHeads(prev) : []
    const heads = pitches.map(({ step, octave, line, alter, explicit }) => {
      const initial = signature.includes(step) ? Math.sign(fifths) : 0
      const current = state.get(line) ?? initial
      const key = step.toLowerCase() + '/' + octave
      // A tie carries the old accidental for the held pitch only. It must
      // not silently change the first new attack in the following measure.
      const held = tied.some((p) => p.line === line && p.alter === alter)
      const conflict = pitches.some((p) => p.line === line && p.alter !== alter)
      const show = explicit || conflict || (!held && current !== alter)
      // Two different alterations on the same staff position require a
      // fresh accidental at the next attack, regardless of chord ordering.
      if (!held || conflict) state.set(line, conflict ? NaN : alter)
      return { key, accidental: show ? ['bb', 'b', 'n', '#', '##'][alter + 2] : undefined }
    })
    if (i >= first) {
      result.push({
        heads,
        main: Math.max(
          0,
          pitches.findIndex((p) => p.index === 0),
        ),
        cancel: before && before !== fifths ? before : undefined,
        continued,
        continues: sameMeasure(s, steps[i + 1]),
      })
    }
  }
  return result
}

// Group by the original beat grid rather than counting from the start of
// each row. Compound meters such as 6/8 have three eighths per pulse.
function pulse(s: Step, pickup: number) {
  const count = s.beats ?? 4
  const units = s.unit >= 1 || count === 1 ? 1 : count % 3 === 0 ? 3 : 2
  return Math.floor((s.offset + pickup + 1e-8) / (units * s.unit))
}

// Match the metronome: a short opening measure ends on the downbeat.
// A standalone exercise need not be a pickup unless explicitly numbered 0.
function pickupLength(steps: readonly Step[], index: number) {
  const first = steps[0]
  if (first.offset || steps[index].start - first.start > steps[index].offset + 1e-8) return 0
  let last = 0
  while (sameMeasure(steps[last], steps[last + 1])) last++
  if (index > last || (last === steps.length - 1 && first.bar !== '0')) return 0
  const length = steps[last].offset + steps[last].length
  return Math.max(0, (first.beats ?? 4) * first.unit - length)
}

// Use the score's own beat unit, including a pickup that starts mid-beat.
// A note within a beat is not necessarily a new beat.
export function beatLabel(steps: readonly Step[], index: number) {
  const s = steps[index]
  const start = (s.offset + pickupLength(steps, index)) / s.unit
  const end = start + s.length / s.unit
  if (end > (s.beats ?? 4) + 1e-7) return ''
  const first = Math.floor(start + 1e-7) + 1
  const last = Math.ceil(end - 1e-7)
  const beats = first === last ? String(first) : first + '–' + last
  const partial = Math.abs(start - (first - 1)) > 1e-7 || Math.abs(end - last) > 1e-7
  return tr(partial ? 'staffView.withinBeat' : 'staffView.beatNumber', { beat: beats })
}

function triplet(steps: readonly Step[], i: number) {
  return (
    steps[i].tuplet === 3 &&
    steps[i + 1]?.tuplet === 3 &&
    steps[i + 2]?.tuplet === 3 &&
    !startsMeasure(steps[i + 1], steps[i]) &&
    !startsMeasure(steps[i + 2], steps[i + 1])
  )
}

export function staffChunks(steps: readonly Step[], rowMode: boolean) {
  const groups: number[][] = []
  for (let start = 0; start < steps.length;) {
    let end = start + 1
    while (end < steps.length && !startsMeasure(steps[end], steps[end - 1])) end++
    const bar = Array.from({ length: end - start }, (_, i) => start + i)
    let split = 0
    if (!rowMode && bar.length > 10) {
      // Prefer a complete beam or triplet at the ten-note page boundary.
      for (const beat of staffRhythm(steps, bar)) {
        if (beat.to - split > 10 && beat.from > split) {
          groups.push(bar.slice(split, beat.from))
          split = beat.from
        }
        while (beat.to - split > 10) {
          groups.push(bar.slice(split, split + 10))
          split += 10
        }
      }
    }
    groups.push(bar.slice(split))
    start = end
  }
  return groups
}

// Return local note indexes for VexFlow. Each complete triplet gets its
// own beam, including adjacent sixteenth-note triples on the same pulse.
export function staffRhythm(steps: readonly Step[], group: readonly number[]) {
  const spans: { from: number; to: number; triple: boolean }[] = []
  if (!group.length) return spans
  const pickup = pickupLength(steps, group[0])
  for (let from = 0; from < group.length;) {
    const i = group[from]
    const triple = from + 2 < group.length && triplet(steps, i)
    let to = from + (triple ? 3 : 1)
    if (!triple) {
      while (
        to < group.length &&
        !triplet(steps, group[to]) &&
        pulse(steps[group[to]], pickup) === pulse(steps[i], pickup)
      )
        to++
    }
    spans.push({ from, to, triple })
    from = to
  }
  return spans
}

// One stroke per uninterrupted run at each depth. A sixteenth beside an
// eighth shares its upper stroke but retains a short second stroke.
// first and last are inclusive offsets within this printed measure fragment.
export function numberBeams(
  steps: readonly Step[],
  group: readonly number[],
  rhythm = staffRhythm(steps, group),
) {
  const runs: { first: number; last: number; level: number }[] = []
  const depths = group.map((i) => figureRhythm(steps[i]).bars)
  const levels = Math.max(0, ...depths)
  for (const { from, to } of rhythm) {
    for (let level = 0; level < levels; level++) {
      for (let i = from; i < to; i++) {
        if (depths[i] <= level) continue
        const first = i
        while (
          i + 1 < to &&
          depths[i + 1] > level &&
          steps[group[i]].midi !== null &&
          steps[group[i + 1]].midi !== null
        )
          i++
        runs.push({ first, last: i, level })
      }
    }
  }
  return runs
}
