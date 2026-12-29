import { tr } from '../i18n'
import { compositionLayout, type Melody, type Note } from './composition'
import { readNumbers } from './editor'
import { keyFor } from './notation'
import { slurStart } from './score'
import { transposeHarmony } from './scoreMarks'

export function beatsOf(notes: Note[]) {
  return notes.reduce((sum, n) => sum + Math.round(n.length * 960), 0) / 960
}
export const beatText = (beats: number) => String(Number(beats.toFixed(3)))

// A boundary in a written tie, slur or triplet cannot be spliced independently.
// Automatic barline ties already share one whole-note index in the draft.
export function cutsGroup(notes: Note[], at: number) {
  if (at <= 0 || at >= notes.length) return false
  const before = notes[at - 1]
  if (notes[at].tieIn || slurStart(before.slur) || before.slur === '连奏') return true
  if (notes[at].tuplet !== 3 || before.tuplet !== 3) return false
  let i = at
  while (notes[i - 1]?.tuplet === 3) i--
  return (at - i) % 3 !== 0
}
export function wholeRange(notes: Note[], first: number, last: number) {
  while (cutsGroup(notes, first)) first--
  while (cutsGroup(notes, last + 1)) last++
  return { first, last }
}
export function selectedNotes(m: Melody) {
  return m.selected ? m.notes.slice(m.cursor, (m.end ?? m.cursor) + 1) : []
}

// A dash changes the duration in place. Keep the caret and the duration
// preset for the next note, including when the extension crosses a bar.
export function extendNote(m: Melody, beats = 1) {
  if (m.end !== undefined && m.end !== m.cursor)
    throw Error(tr('compositionPhrases.selectANoteBeforeAddingA'))
  const index = m.selected ? m.cursor : m.cursor - 1
  const note = m.notes[index]
  if (!note || m.gap) throw Error(tr('compositionPhrases.enterOrSelectANoteBefore'))
  if (note.tuplet || note.tieMarks?.length)
    throw Error(tr('compositionAdvanced.keepTheOriginalDurationsOfTriplets'))
  if (note.length + beats > 256) throw Error(tr('scoreEditor.aNoteCanTExceed256'))
  const notes = m.notes.slice()
  notes[index] = { ...note, length: note.length + beats }
  return { result: { ...m, notes, end: undefined }, index }
}

export function splicePhrase(m: Melody, fragment: Note[], replace = false): Melody {
  const start = m.selected && !replace ? (m.end ?? m.cursor) + 1 : m.cursor
  const after = m.selected && replace ? (m.end ?? m.cursor) + 1 : start
  if (cutsGroup(m.notes, start) || cutsGroup(m.notes, after))
    throw Error(tr('compositionPhrases.selectTheEntireTieSlurOr'))
  const gap = m.gap ? [{ midi: null, length: m.gap }] : []
  const notes = [...m.notes.slice(0, start), ...gap, ...fragment, ...m.notes.slice(after)]
  const cursor = start + gap.length
  return {
    ...m,
    notes,
    cursor,
    gap: 0,
    selected: !!fragment.length,
    end: fragment.length ? cursor + fragment.length - 1 : undefined,
  }
}
export function transposePhrase(m: Melody, amount: number, entire: boolean): Melody {
  if (!Number.isInteger(amount) || Math.abs(amount) > 24)
    throw Error(tr('compositionPhrases.enterAnIntegerFrom24To'))
  const root = entire ? 60 + ((m.root + amount) % 12) : m.root
  const fifths = keyFor(root)
  const first = entire ? 0 : m.cursor
  const last = entire ? m.notes.length - 1 : (m.end ?? m.cursor)
  if (!entire && (!m.selected || cutsGroup(m.notes, first) || cutsGroup(m.notes, last + 1)))
    throw Error(tr('compositionPhrases.selectTheEntireTieSlurOr'))
  const move = (midi: number) => {
    const result = midi + amount
    if (result < 0 || result > 127)
      throw Error(tr('compositionPhrases.transposedPitchIsOutsideTheSupported'))
    return result
  }
  const mark = (n: Pick<Note, 'harmony' | 'fingering'>) => ({
    harmony: transposeHarmony(n.harmony, amount, fifths),
    fingering: amount % 12 ? undefined : n.fingering,
  })
  const notes = m.notes.map((n, i) =>
    i < first || i > last
      ? n
      : {
          ...n,
          ...mark(n),
          midi: n.midi === null ? null : move(n.midi),
          chord: n.chord?.map(move),
          grace: n.grace === undefined ? undefined : move(n.grace),
          tieMarks: n.tieMarks?.map((t) => ({ ...mark(t), tick: t.tick })),
          spelling: undefined,
          chordNames: undefined,
        },
  )
  return { ...m, notes, root }
}
export function canTie(notes: Note[]) {
  return (
    notes.length > 1 &&
    notes.every(
      (n) =>
        n.midi !== null &&
        n.midi === notes[0].midi &&
        !n.chord?.length &&
        !n.tuplet &&
        !n.slur &&
        !n.tieIn &&
        !n.tieMarks?.length,
    ) &&
    notes
      .slice(1)
      .every(
        (n) =>
          !n.lyric && !n.dynamic && !n.tempo && !n.ornament && !n.expression && n.grace === undefined,
      ) &&
    beatsOf(notes) <= 256
  )
}
export function joinPhrase(m: Melody) {
  const notes = selectedNotes(m)
  if (!canTie(notes)) throw Error(tr('compositionPhrases.onlyAdjacentNotesOfTheSame'))
  const joined = { ...notes[0], length: beatsOf(notes) }
  let tick = 0
  for (const [i, n] of notes.entries()) {
    if (i && (n.fingering || n.harmony)) {
      joined.tieMarks ??= []
      joined.tieMarks.push({ tick, harmony: n.harmony, fingering: n.fingering })
    }
    tick += Math.round(n.length * 960)
  }
  return { ...splicePhrase(m, [joined], true), end: undefined }
}

export function numbersPreview(text: string, m: Melody, root = m.root) {
  const fragment = readNumbers(text, root).map((n) => ({
    ...n,
    length: Math.round(n.length * 960) / 960,
  }))
  const result = splicePhrase(m, fragment)
  const { steps } = compositionLayout(result)
  return { result, fragment, bars: steps.at(-1)!.bar }
}
