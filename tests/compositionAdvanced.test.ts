import { expect, test, vi } from 'vitest'
import {
  compositionDrafts,
  compositionLayout,
  newComposition,
  type Note,
} from '../src/learning/composition'
import { editNote, noteFields } from '../src/learning/compositionAdvanced'
import { useComposition } from '../src/learning/useComposition'

const tone = { midi: 60, length: 1 }
const rest = { midi: null, length: 0.5 }
function selected(...notes: Note[]) {
  return { ...newComposition().music, notes, selected: true }
}

test('替换歌词和表情不改变拼写、指法、连奏和跨小节标记，清空仅移除对应字段', () => {
  const original: Note = {
    ...tone,
    length: 5,
    spelling: 'C4',
    fingering: 2,
    harmony: 'C',
    tieMarks: [{ tick: 3840, harmony: 'Am', fingering: 3 }],
    chord: [64, 67],
    chordNames: ['E4', 'G4'],
    slur: '连奏起',
    clef: 'alto',
    expression: '柔和',
    lyric: '啊',
    grace: 0,
    dynamic: 'ppp',
    tempo: 72,
    ornament: 'turn',
  }
  const m = selected(original, { ...tone, slur: '连奏止' })
  const fields = noteFields(original)
  fields.lyric = '哦'
  fields.expression = '渐强'
  const revised = editNote(m, fields, 'replace')
  expect(revised.notes[0]).toEqual({ ...original, lyric: '哦', expression: '渐强' })
  expect(compositionLayout(revised).steps[1]).toMatchObject({
    harmony: 'Am',
    fingering: 3,
    tieIn: true,
  })
  expect(original.lyric).toBe('啊')
  const cleared = editNote(revised, { ...noteFields(), length: 5 }, 'replace').notes[0]
  for (const key of [
    'chord',
    'chordNames',
    'expression',
    'lyric',
    'grace',
    'tempo',
    'ornament',
    'dynamic',
  ] as const)
    expect(cleared[key]).toBeUndefined()
  expect(cleared.harmony).toBe('C')
})

test('附加音顺序改变时沿用各音的写法，改变主音时只去掉过时的拼写与指法', () => {
  const old = { ...tone, spelling: 'C4', fingering: 1, chord: [63, 67], chordNames: ['E♭4', 'G4'] }
  const next = editNote(selected(old), { ...noteFields(old), midi: 61, chord: '67， 63 70' }, 'replace')
  expect(next.notes[0].spelling).toBeUndefined()
  expect(next.notes[0].fingering).toBeUndefined()
  expect(compositionLayout(next).steps[0].chordNames).toEqual(['G4', 'E♭4', 'A♯4'])
})

test('手动前插、末尾追加、休止和删除共用谱面光标，不覆盖原曲', () => {
  const m = selected(tone, rest)
  const before = editNote(m, noteFields(rest), 'insert')
  expect(before.notes).toEqual([rest, tone, rest])
  expect(before.cursor).toBe(1)
  const last = editNote(m, { ...noteFields(tone), midi: 127, length: 0.0625 }, 'append')
  expect(last.notes).toEqual([tone, rest, { midi: 127, length: 0.0625 }])
  expect(last.cursor).toBe(3)
  expect(editNote(m, noteFields(), 'delete').notes).toEqual([rest])
  expect(m.notes).toEqual([tone, rest])
  expect(() => editNote({ ...m, end: 1 }, noteFields(), 'replace')).toThrow('选中一个音符')
})

test('禁止拆散连音组或悄悄删掉和弦，保留三连音精确拍数', () => {
  const tied = selected(tone, { ...tone, tieIn: true })
  expect(() => editNote(tied, { ...noteFields(), chord: '65' }, 'replace')).toThrow('延音线')
  expect(() => editNote(tied, noteFields(), 'delete')).toThrow('完整')
  expect(() => editNote({ ...tied, cursor: 1 }, noteFields(), 'insert')).toThrow('组内')
  const triplet = { ...tone, tuplet: 3, length: 1 / 3 }
  const m = selected(triplet, triplet, triplet)
  expect(() => editNote(m, noteFields(tone), 'replace')).toThrow('三连音')
  expect(editNote(m, { ...noteFields(triplet), dynamic: 'mp' }, 'replace').notes[0].length).toBe(1 / 3)
  const chord = { ...tone, chord: [67] }
  expect(() => editNote(selected(chord), { ...noteFields(chord), rest: true }, 'replace')).toThrow(
    '休止符',
  )
})

test('拒绝无效拍数、重复或越界的附加音、倚音和局部速度', () => {
  for (const field of [
    { length: 0 },
    { length: 0.0001 },
    { length: 257 },
    { chord: '60 67' },
    { chord: '68 68' },
    { chord: '2.5' },
    { grace: -1 },
    { tempo: 401 },
    { midi: 128 },
  ])
    expect(() => editNote(selected(tone), { ...noteFields(), ...field }, 'append')).toThrow()
})

test('旧稿休止符携带装饰时可单独修改歌词，空附加音拼写不妨碍补入和弦', () => {
  const legacy = { ...rest, ornament: 'turn', grace: 72, chordNames: [] }
  const next = editNote(selected(legacy), { ...noteFields(legacy), lyric: '啊' }, 'replace')
  expect(next.notes[0]).toMatchObject({ ...legacy, lyric: '啊' })
  const pitched = editNote(next, { ...noteFields(tone), chord: '64 67' }, 'replace')
  expect(compositionLayout(pitched).steps[0].chordNames).toEqual(['E4', 'G4'])
})

test('高级音符与附加声部共享撤销、重做和本机草稿', () => {
  const store: Record<string, unknown> = {
    setItem(key: string, value: string) {
      store[key] = value
    },
    getItem(key: string) {
      return store[key]
    },
  }
  vi.stubGlobal('localStorage', store)
  try {
    const editor = useComposition(true)
    editor.edit(
      editNote(editor.music.value, { ...noteFields(), lyric: '啊', chord: '64 67' }, 'append'),
    )
    const parts = [{ name: '附加声部', steps: editor.plan.value.steps, bpm: 80 }]
    editor.edit({ parts })
    editor.edit({ parts: [] })
    editor.undo()
    expect(compositionDrafts()[0].music.parts).toEqual(parts)
    editor.undo()
    expect(editor.music.value.parts).toBeUndefined()
    expect(editor.music.value.notes[0].lyric).toBe('啊')
    editor.undo(true)
    expect(editor.music.value.parts).toEqual(parts)
  } finally {
    vi.unstubAllGlobals()
  }
})
