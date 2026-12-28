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
    throw Error('请先在谱面选中一个音符。')
  if (action === 'delete') return splicePhrase(m, [], true)

  const old = action === 'replace' ? selected : undefined
  const midi = fields.rest ? null : fields.midi
  if (midi !== null && !validMidi(midi)) throw Error('音高需在 MIDI 0–127 之间。')
  const length = fields.length
  const ticks = length * 960
  if (!(length > 0 && length <= 256) || Math.abs(ticks - Math.round(ticks)) > 1e-6)
    throw Error('拍数需在 0 到 256 之间，最小单位为 1/960 拍。')
  if (old && length !== old.length && (old.tuplet || old.tieMarks?.length))
    throw Error('请保留三连音或带分段标记的延音时值。')

  const grace = fields.grace === '' ? undefined : fields.grace
  const tempo = fields.tempo === '' ? undefined : fields.tempo
  if (grace !== undefined && !validMidi(grace)) throw Error('倚音需填写 MIDI 0–127 的整数。')
  if (tempo !== undefined && tempo !== old?.tempo && !(tempo >= 10 && tempo <= 400))
    throw Error('局部速度需在 10–400 之间。')

  const chord = fields.chord
    .split(/[\s,，]+/)
    .filter(Boolean)
    .map(Number)
  const changed = chord.join() !== (old?.chord ?? []).join()
  if (changed || midi !== old?.midi) {
    if (chord.length > 11 || !chord.every(validMidi))
      throw Error('最多填写 11 个 MIDI 0–127 的附加音。')
    if (new Set([midi, ...chord]).size !== chord.length + 1)
      throw Error('和弦附加音不能与主音或其他附加音重复。')
    if (old && (old.tieIn || m.notes[m.cursor + 1]?.tieIn))
      throw Error('请保留延音线两端的音高与和弦。')
  }
  if (midi === null && old?.slur && old.midi !== null) throw Error('圆滑线内的音符不能改成休止符。')
  // Older drafts can contain a grace or ornament on a rest. Allow unrelated
  // edits without requiring users to erase those markings.
  if (
    midi === null &&
    (chord.length ||
      (grace !== undefined && (old?.midi !== null || grace !== old.grace)) ||
      (fields.ornament && (old?.midi !== null || fields.ornament !== old.ornament)))
  )
    throw Error('请先清空附加音、倚音和装饰，再写入休止符。')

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
  if (cutsGroup(m.notes, at)) throw Error('不能在延音、圆滑线或三连音组内插入，请选中组首。')
  return writeNote({ ...m, selected: false, cursor: at, end: undefined }, note)
}
