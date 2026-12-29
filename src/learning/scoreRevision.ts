import { tr } from '../i18n'
import { pitchName } from './notation'
import { startsMeasure } from './paperRows'
import { fragmentSlur, trimSlur, type Step } from './score'
import type { Sheet } from './scoreFiles'

export type ScoreChange = Pick<Step, 'midi' | 'length'>
export type ScoreRevision = {
  steps: Step[]
  // One original event can occupy several fragments after a duration edit.
  origins: number[]
  first: number[]
  last: number[]
}
const epsilon = 1e-8

function changeStep(step: Step, { midi, length }: ScoreChange): Step {
  if (midi !== null && (!Number.isInteger(midi) || midi < 0 || midi > 127))
    throw Error(tr('scoreRevision.pitchOutsideTheMidiRange'))
  if (!Number.isFinite(length) || length <= 0 || length > 256)
    throw Error(tr('scoreRevision.invalidNoteValue'))
  if (step.tuplet === 3 && step.length !== length) throw Error(tr('scoreRevision.youCanTChangeASingle'))
  if (midi === step.midi) return { ...step, length }
  if (midi === null && step.chord?.length) throw Error(tr('scoreRevision.theMainNoteOfAChord'))
  if (midi !== null && step.chord?.includes(midi))
    throw Error(tr('scoreRevision.thisPitchDuplicatesAnotherChordTone'))
  const note = { ...step, length, midi, name: midi === null ? '休止' : pitchName(midi, step.fifths) }
  if (midi === null || step.midi === null || (midi - step.midi) % 12) delete note.fingering
  if (midi === null) {
    note.tieIn = note.tieOut = false
    delete note.grace
    delete note.ornament
  }
  return note
}

// Keep barlines and signature changes at the times given by the original score.
// In particular the first bar may be a pickup and labels need not be unique.
function boundaries(source: readonly Step[], end: number) {
  const grid = source.filter(
    (s, i) => !i || s.bar !== source[i - 1].bar || startsMeasure(s, source[i - 1]),
  )
  const tail = source.at(-1)!
  const width = (tail.beats ?? 4) * tail.unit
  const start = Math.max(tail.start + tail.length, tail.start - tail.offset + width)
  for (let i = 1; start + (i - 1) * width < end - epsilon; i++) {
    if (grid.length >= 5000) throw Error(tr('scoreRevision.thisEditWouldExceed5000'))
    const bar = /^\d+$/.test(tail.bar) ? String(Number(tail.bar) + i) : tail.bar + '+' + i
    grid.push({ ...tail, bar, offset: 0, start: start + (i - 1) * width })
  }
  return grid
}

// Only the first fragment carries the attack and its annotations. Chord
// pitches, key spelling and the slur still extend across the new barline.
function continuation(note: Step) {
  delete note.fingering
  delete note.harmony
  delete note.lyric
  delete note.dynamic
  delete note.expression
  delete note.tempo
  delete note.ornament
  delete note.grace
}

export function reviseScore(
  source: readonly Step[],
  changes: ReadonlyMap<number, ScoreChange>,
): ScoreRevision {
  const notes = source.slice()
  let reflowFrom = notes.length
  for (const [i, change] of changes) {
    if (!source[i]) throw Error(tr('scoreRevision.couldnTFindTheNoteTo'))
    notes[i] = changeStep(source[i], change)
    if (change.length !== source[i].length) reflowFrom = Math.min(reflowFrom, i)
  }
  for (const i of changes.keys()) {
    const { midi } = notes[i]
    if (midi === source[i].midi) continue
    if (midi === null && notes[i].slur) {
      const prev = notes[i - 1]
      const next = notes[i + 1]
      const { left, right } = trimSlur(prev?.slur, notes[i].slur, next?.slur)
      notes[i].slur = ''
      if (prev && left !== prev.slur) notes[i - 1] = { ...prev, slur: left ?? '' }
      if (next && right !== next.slur) notes[i + 1] = { ...next, slur: right ?? '' }
    }
    if (
      ((source[i].tieIn || source[i - 1]?.tieOut) && notes[i - 1]?.midi !== midi) ||
      ((source[i].tieOut || source[i + 1]?.tieIn) && notes[i + 1]?.midi !== midi)
    )
      throw Error(tr('scoreRevision.changeBothEndsOfTheTie'))
  }

  // No need to quantize or even re-measure music before the first time edit.
  const prefix = notes.slice(0, reflowFrom)
  const indices = prefix.map((_, i) => i)
  const result: ScoreRevision = {
    steps: prefix,
    origins: indices,
    first: indices.slice(),
    last: indices.slice(),
  }
  if (reflowFrom === notes.length) return result

  let time = source[reflowFrom].start
  const grid = boundaries(
    source,
    notes.slice(reflowFrom).reduce((t, note) => t + note.length, time),
  )
  let section = 0
  while (grid[section + 1] && grid[section + 1].start <= time) section++
  let triplet = 0
  for (let i = reflowFrom; i < notes.length; i++) {
    const note = notes[i]
    result.first.push(result.steps.length)
    if (grid[section + 1] && time >= grid[section + 1].start - epsilon) {
      time = grid[++section].start
      if (triplet) throw Error(tr('scoreRevision.thisEditWouldSplitATriplet'))
    }
    const end = time + note.length
    let continued = false
    do {
      const { bar, start, offset, unit, beats, fifths, clef } = grid[section]
      const next = grid[section + 1]?.start ?? Infinity
      const split = next < end - epsilon
      if (note.tuplet === 3 && split) throw Error(tr('scoreRevision.thisEditWouldSplitATriplet'))
      const fragment: Step = {
        ...note,
        bar,
        unit,
        beats,
        fifths,
        clef,
        start: time,
        offset: offset + (time - start),
        length: split ? next - time : continued ? end - time : note.length,
        tieIn: note.tieIn || (continued && note.midi !== null),
        tieOut: note.tieOut || (split && note.midi !== null),
        slur: fragmentSlur(note.slur, continued, split),
      }
      if (continued) {
        continuation(fragment)
        fragment.name = result.steps.at(-1)!.name
      } else if (note.midi !== null && note.midi !== source[i].midi && fifths !== note.fifths) {
        // A previous duration edit may have moved the new pitch into a different key.
        fragment.name = pitchName(note.midi, fifths)
      }
      if (result.steps.length >= 5000) throw Error(tr('scoreRevision.thisEditWouldExceed5000'))
      result.steps.push(fragment)
      result.origins.push(i)
      time = split ? next : end
      if (split) section++
      continued = true
    } while (time < end)
    result.last.push(result.steps.length - 1)
    if (note.tuplet === 3) triplet = (triplet + 1) % 3
  }
  return result
}

export function remapRange<T extends { left: number; right: number; position?: number }>(
  range: T,
  { first, last }: ScoreRevision,
): T {
  const result = { ...range, left: first[range.left], right: last[range.right] }
  if (range.position !== undefined) result.position = first[range.position]
  return result
}

export function remapSheet(sheet: Sheet, revision: ScoreRevision): Sheet {
  const { steps, first } = revision
  const revised = { ...sheet, steps, marks: sheet.marks.map((m) => remapRange(m, revision)) }
  if (sheet.breaths) revised.breaths = sheet.breaths.map((i) => first[i])
  if (sheet.locks) {
    revised.locks = {}
    for (const [index, lock] of Object.entries(sheet.locks)) {
      const i = Number(index)
      if (sheet.steps[i] && sheet.steps[i].midi === steps[first[i]].midi) revised.locks[first[i]] = lock
    }
  }
  return revised
}
