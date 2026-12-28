import { expect, test } from 'vitest'
import {
  compositionLayout,
  newComposition,
  writeNote,
  type Melody,
  type Note,
} from '../src/learning/composition'
import {
  beatsOf,
  canTie,
  extendNote,
  joinPhrase,
  numbersPreview,
  selectedNotes,
  splicePhrase,
  transposePhrase,
  wholeRange,
} from '../src/learning/compositionPhrases'
import { NumberInputError, toXml } from '../src/learning/editor'

const note: Note = { midi: 60, length: 1 }
const marked: Note = {
  ...note,
  lyric: '字',
  harmony: 'C',
  chord: [64, 67],
  chordNames: ['E4', 'G4'],
  fingering: 1,
  grace: 59,
}
const pause = { midi: null, length: 2 }
function select(notes: Note[], cursor = 0, end = notes.length - 1): Melody {
  return { ...newComposition().music, notes, selected: true, cursor, end }
}

test('重复后选中副本，整段替换不改变前后音符或原来的标记', () => {
  const m = select([pause, marked, note, pause], 1, 2)
  const repeated = splicePhrase(m, selectedNotes(m))
  expect(repeated).toMatchObject({
    cursor: 3,
    end: 4,
    selected: true,
    notes: [pause, marked, note, marked, note, pause],
  })
  const changed = splicePhrase(repeated, [pause], true)
  expect(changed.notes).toEqual([pause, marked, note, pause, pause])
  expect(splicePhrase(changed, [], true)).toMatchObject({
    cursor: 3,
    selected: false,
    end: undefined,
    notes: m.notes,
  })
  expect(m.notes[1]).toEqual(marked)
  expect(writeNote(m, note)).toBe(m)
})

test('完整选区粘贴的光标和音符长度均按拍位计算，自动休止不计入新选区', () => {
  const m = { ...newComposition().music, gap: 2.5 }
  const pasted = splicePhrase(m, [marked, pause])
  expect(pasted).toMatchObject({ cursor: 1, end: 2, selected: true, gap: 0 })
  expect(beatsOf(pasted.notes)).toBe(5.5)
  expect(beatsOf(selectedNotes(pasted))).toBe(3)
  expect(compositionLayout(pasted).origins).toEqual([0, 1, 2, 2])
})

test('三连音、圆滑线及延音链必须完整选取，整数拍点消除映射误差', () => {
  const triplet = { ...note, tuplet: 3, length: 1 / 3 }
  const notes = [
    ...Array(6).fill(triplet),
    note,
    { ...note, tieIn: true },
    { ...note, slur: '连奏起' },
    { ...note, slur: '连奏止' },
  ]
  expect(wholeRange(notes, 1, 3)).toEqual({ first: 0, last: 5 })
  expect(wholeRange(notes, 7, 8)).toEqual({ first: 6, last: 9 })
  expect(compositionLayout(select(notes)).origins).toEqual(notes.map((_, i) => i))
  expect(() => splicePhrase(select(notes, 1, 1), [note], true)).toThrow('完整')
  expect(() => transposePhrase(select(notes, 7, 7), 2, false)).toThrow('完整')
})

test('同音连接会保留延音段内的和弦标记，XML 内的延音只跨实际音符', () => {
  const m = select([
    { ...note, length: 4 },
    { ...note, harmony: 'C', fingering: 2 },
  ])
  const joined = joinPhrase(m)
  expect(joined).toMatchObject({
    cursor: 0,
    selected: true,
    end: undefined,
    notes: [{ length: 5, tieMarks: [{ tick: 3840, harmony: 'C' }] }],
  })
  const { steps, origins } = compositionLayout(joined)
  expect(origins).toEqual([0, 0])
  expect(steps[1]).toMatchObject({ tieIn: true, harmony: 'C', fingering: 2 })
  expect(toXml(steps, 80)).toContain('<tie type="start"/>')
  expect(canTie([note, marked])).toBe(false)
  expect(canTie([note, pause])).toBe(false)
  expect(() => joinPhrase(select([note, { ...note, lyric: '字' }]))).toThrow()
})

test('移调同时处理和弦、装饰音和歌词，整曲移动调号，局部保持原调', () => {
  const m = select([marked, pause, note], 0, 1)
  const phrase = transposePhrase(m, 2, false)
  expect(phrase.root).toBe(60)
  expect(phrase.notes[0]).toMatchObject({
    midi: 62,
    chord: [66, 69],
    harmony: 'D',
    grace: 61,
    lyric: '字',
    fingering: undefined,
  })
  expect(phrase.notes[2]).toBe(note)
  expect(m.notes[0].chord).toEqual([64, 67])
  const moved = transposePhrase(m, -2, true)
  expect(moved.root).toBe(70)
  expect(moved.notes[0].harmony).toBe('B♭')
  expect(moved.notes[2].midi).toBe(58)
  expect(transposePhrase(m, 12, false).notes[0].fingering).toBe(1)
  expect(() => transposePhrase(select([{ ...note, chord: [127] }]), 1, true)).toThrow('超出')
  expect(() => transposePhrase(m, 2.5, true)).toThrow('整数')
})

test('增时线只延长光标前或选中的音，保留原标记、光标和跨小节延音', () => {
  const m = { ...newComposition().music, notes: [marked, note], cursor: 1 }
  const { result, index } = extendNote(m, 4)
  expect(index).toBe(0)
  expect(result.notes).toEqual([{ ...marked, length: 5 }, note])
  expect(result.cursor).toBe(1)
  expect(result.selected).toBe(false)
  expect(m.notes[0].length).toBe(1)
  expect(compositionLayout(result).steps.map((s) => [s.length, s.tieIn])).toEqual([
    [4, false],
    [1, true],
    [1, false],
  ])
  const chosen = extendNote({ ...m, selected: true }).result
  expect(chosen.notes).toEqual([marked, { ...note, length: 2 }])
  expect(chosen.selected).toBe(true)
  const one = numbersPreview('1-', newComposition().music).result
  expect(extendNote(one).result.notes[0].length).toBe(3)
})

test('增时线不跨越空拍或修改多音选区、三连音、分段标记和超过上限的音', () => {
  const m = newComposition().music
  expect(() => extendNote(m)).toThrow('先写入')
  expect(() => extendNote({ ...m, notes: [note], cursor: 1, gap: 1 })).toThrow('先写入')
  expect(() => extendNote(select([note, note]))).toThrow('点选一个音符')
  expect(() => extendNote(select([{ ...note, tuplet: 3 }]))).toThrow('三连音')
  expect(() => extendNote(select([{ ...note, tieMarks: [{ tick: 480 }] }]))).toThrow('分段标记')
  expect(() => extendNote(select([note]), 256)).toThrow('256')
})

test('数字简谱解析先验证整谱，保留延音、同音拼写与原文的边界', () => {
  const m = newComposition().music
  const parsed = numbersPreview('1 ~ 1 | 0:1.5 #2:0.5', m)
  expect(parsed.bars).toBe('1')
  expect(parsed.fragment[1].tieIn).toBe(true)
  expect(parsed.fragment[3].spelling).toBeTruthy()
  expect(() => numbersPreview('1 8', m)).toThrow('8')
  expect(() => numbersPreview('1', { ...m, notes: Array(5000).fill(note) })).toThrow('5000')
  expect(m.notes).toEqual([])
})

test.each([
  ['1 1 ｜\n （2 3） ～ 2', '2', 2, 10, '延音线'],
  ['1～1 ｜\r\n  1～', '～', 2, 4, '延音线'],
  ['1｜\n （1 2', '（', 2, 2, '缺少右括号'],
  ['（1 1） |\n  0 8:2', '8:2', 2, 5, '无法读取'],
  ['（1 1）\n1 #0', '#0', 2, 3, '休止符'],
  ['1  （2 3） 1 𝄞', '𝄞', 1, 12, '无法读取'],
  ['1 1:34', '1:34', 1, 3, '超限'],
])('数字简谱定位原文中的错误，不更改已有选区或旋律 %s', (text, token, row, column, reason) => {
  const m = select([note])
  const before = structuredClone(m)
  try {
    numbersPreview(text, m)
  } catch (error) {
    if (!(error instanceof NumberInputError)) throw error
    expect(error.message).toContain('第 ' + row + ' 行第 ' + column + ' 列')
    expect(error.message).toContain(reason)
    expect(text.slice(error.start, error.end)).toBe(token)
    expect(m).toEqual(before)
    return
  }
  throw Error('应在原文中定位错误')
})

test('过长输入指向越界处，已排谱的事件上限给出小节与拆分建议', () => {
  const m = newComposition().music
  expect(() => numbersPreview('1 '.repeat(2500) + '\n2', m)).toThrow(/第 2 行第 1 列.*2500.*分段/)
  expect(() => numbersPreview('1:32 '.repeat(626), m)).toThrow(/第 5001 小节.*5000.*拆成两份/)
})

test('替换主音保留原歌词、附加音和节奏，只清除不再匹配的音名与指法', () => {
  const m = { ...select([{ ...marked, spelling: 'C4' }]), end: undefined }
  const result = writeNote(m, { midi: 62, length: 1 })
  expect(result.notes[0]).toEqual({
    midi: 62,
    length: 1,
    harmony: 'C',
    lyric: '字',
    chord: [64, 67],
    chordNames: ['E4', 'G4'],
    grace: 59,
  })
  expect(m.notes[0].fingering).toBe(1)
})
