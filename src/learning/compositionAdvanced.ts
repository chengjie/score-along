import { tr } from '../i18n'
import { writeNote, type Melody, type Note } from './composition'
import { cutsGroup, splicePhrase } from './compositionPhrases'

export type NoteAction = 'replace' | 'insert' | 'append' | 'delete'

export function noteFields(note?: Note) {
  return {
    midi: note?.midi ?? 60,
    rest: note?.midi === null,
    length: note?.length ?? 1,
    chord: note?.chord?.join(' ') ?? '',
    lyric: note?.lyric ?? '',
    expression: note?.expression ?? '',
    dynamic: note?.dynamic ?? '',
    ornament: note?.ornament ?? '',
    grace: note?.grace ?? ('' as const),
    tempo: note?.tempo ?? ('' as const),
  }
}

const validMidi = (n: number) => Number.isInteger(n) && n >= 0 && n <= 127

export function editNote(m: Melody, fields: ReturnType<typeof noteFields>, action: NoteAction): Melody {
  const selected = m.selected && m.end === undefined ? m.notes[m.cursor] : undefined
  if ((action === 'replace' || action === 'delete') && !selected)
    throw Error(tr('compositionAdvanced.selectANoteInTheScore'))
  if (action === 'delete') return splicePhrase(m, [], true)

  const old = action === 'replace' ? selected : undefined
  const midi = fields.rest ? null : fields.midi
  if (midi !== null && !validMidi(midi)) throw Error(tr('compositionAdvanced.pitchMustBeMidi0127'))
  const length = fields.length
  const ticks = length * 960
  if (!(length > 0 && length <= 256) || Math.abs(ticks - Math.round(ticks)) > 1e-6)
    throw Error(tr('compositionAdvanced.durationMustBeBetween0And'))
  if (old && length !== old.length && (old.tuplet || old.tieMarks?.length))
    throw Error(tr('compositionAdvanced.keepTheOriginalDurationsOfTriplets'))

  const grace = fields.grace === '' ? undefined : fields.grace
  const tempo = fields.tempo === '' ? undefined : fields.tempo
  if (grace !== undefined && !validMidi(grace))
    throw Error(tr('compositionAdvanced.enterAWholeMidiNumberFrom'))
  if (tempo !== undefined && tempo !== old?.tempo && !(tempo >= 10 && tempo <= 400))
    throw Error(tr('compositionAdvanced.localTempoMustBeBetween10'))

  const chord = fields.chord
    .split(/[\s,，]+/)
    .filter(Boolean)
    .map(Number)
  const changed = chord.join() !== (old?.chord ?? []).join()
  if (changed || midi !== old?.midi) {
    if (chord.length > 11 || !chord.every(validMidi))
      throw Error(tr('compositionAdvanced.enterUpTo11ExtraNotes'))
    if (new Set([midi, ...chord]).size !== chord.length + 1)
      throw Error(tr('compositionAdvanced.extraChordNotesMustBeDistinct'))
    if (old && (old.tieIn || m.notes[m.cursor + 1]?.tieIn))
      throw Error(tr('compositionAdvanced.keepTheSamePitchAndChord'))
  }
  if (midi === null && old?.slur && old.midi !== null)
    throw Error(tr('compositionAdvanced.notesWithinASlurCanT'))
  // Older drafts can contain a grace or ornament on a rest. Allow unrelated
  // edits without requiring users to erase those markings.
  if (
    midi === null &&
    (chord.length ||
      (grace !== undefined && (old?.midi !== null || grace !== old.grace)) ||
      (fields.ornament && (old?.midi !== null || fields.ornament !== old.ornament)))
  )
    throw Error(tr('compositionAdvanced.removeExtraNotesGraceNotesAnd'))

  const at = action === 'append' ? m.notes.length : m.cursor
  const note: Note = {
    midi,
    length,
    grace,
    tempo,
    lyric: fields.lyric || undefined,
    expression: fields.expression || undefined,
    dynamic: fields.dynamic || undefined,
    ornament: fields.ornament || undefined,
    clef: at < m.notes.length ? m.notes[at].clef : m.notes.at(-1)?.clef,
  }
  // Reuse written accidentals on retained chord tones, even after reordering.
  if (changed) {
    note.chord = chord.length ? chord : undefined
    const names = old?.chordNames
    const pitches = old?.chord
    note.chordNames =
      chord.length && names && pitches
        ? chord.map((pitch) => names[pitches.indexOf(pitch)] ?? '')
        : undefined
  }
  if (old) return writeNote(m, note)
  if (cutsGroup(m.notes, at)) throw Error(tr('compositionAdvanced.selectTheFirstNoteOfThe'))
  return writeNote({ ...m, selected: false, cursor: at, end: undefined }, note)
}
