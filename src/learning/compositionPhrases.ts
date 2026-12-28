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
export function splicePhrase(m: Melody, fragment: Note[], replace = false): Melody {
  const start = m.selected && !replace ? (m.end ?? m.cursor) + 1 : m.cursor
  const after = m.selected && replace ? (m.end ?? m.cursor) + 1 : start
  if (cutsGroup(m.notes, start) || cutsGroup(m.notes, after))
    throw Error('请先选中完整的延音、圆滑线或三连音组。')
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
  if (!Number.isInteger(amount) || Math.abs(amount) > 24) throw Error('请输入 −24 到 24 之间的整数。')
  const root = entire ? 60 + ((m.root + amount) % 12) : m.root
  const fifths = keyFor(root)
  const first = entire ? 0 : m.cursor
  const last = entire ? m.notes.length - 1 : (m.end ?? m.cursor)
  if (!entire && (!m.selected || cutsGroup(m.notes, first) || cutsGroup(m.notes, last + 1)))
    throw Error('请先选中完整的延音、圆滑线或三连音组。')
  const move = (midi: number) => {
    const result = midi + amount
    if (result < 0 || result > 127) throw Error('移调后音高超出可保存范围。')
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
  if (!canTie(notes)) throw Error('只能连接一组相邻的同音。')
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
