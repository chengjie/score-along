import { expect, test, vi } from 'vitest'
import { compositionLayout, newComposition, type Note } from '../src/learning/composition'
import {
  harmonyCandidate,
  harmonyKinds,
  harmonyRoots,
  harmonySpans,
  hasHarmony,
  markHarmony,
} from '../src/learning/compositionHarmony'
import { splicePhrase, transposePhrase } from '../src/learning/compositionPhrases'
import { flatten, layout, toXml } from '../src/learning/editor'
import { targets } from '../src/learning/follow'
import { partsXML } from '../src/learning/parts'
import { validHarmony } from '../src/learning/scoreMarks'
import * as shelf from '../src/learning/shelf'
import { useComposition } from '../src/learning/useComposition'

const note = { midi: 60, length: 1 }
const rest = { midi: null, length: 1 }
const music = (...notes: Note[]) => ({ ...newComposition().music, notes })

test('各调的 12 个根音均能组成五种可导出的和弦，升降号依调号拼写', () => {
  expect(harmonyRoots(1)[6]).toBe('F♯')
  expect(harmonyRoots(-1)[10]).toBe('B♭')
  expect(harmonyKinds.map((k) => k.suffix)).toEqual(['', 'm', '7', 'maj7', 'm7'])
  for (let fifths = -7; fifths <= 7; fifths++) {
    const roots = harmonyRoots(fifths)
    expect(new Set(roots).size).toBe(12)
    for (const [i, root] of roots.entries()) {
      for (const { suffix } of harmonyKinds) {
        const candidate = harmonyCandidate(root + suffix)!
        expect(validHarmony(candidate.name)).toBe(true)
        expect(candidate.tones[0]).toBe(root)
        expect(candidate.midis[0]).toBe(48 + i)
      }
    }
  }
})

test('三度堆叠保留字母顺序，同音异名有相同音高，复杂和弦不猜测', () => {
  expect(harmonyCandidate('C♯maj7')?.tones).toEqual(['C♯', 'E♯', 'G♯', 'B♯'])
  expect(harmonyCandidate('D♭maj7')?.tones).toEqual(['D♭', 'F', 'A♭', 'C'])
  expect(harmonyCandidate('D♭maj7')?.midis).toEqual(harmonyCandidate('C♯maj7')?.midis)
  expect(harmonyCandidate('B♭m7')?.tones).toEqual(['B♭', 'D♭', 'F', 'A♭'])
  expect(harmonyCandidate('F♯7')?.midis).toEqual([54, 58, 61, 64])
  expect(harmonyCandidate('Cm')?.midis).toEqual([48, 51, 55])
  for (const name of [undefined, '', 'Q', 'C#', 'C/E', 'Caug', 'Cmaj9', 'Cm7♭5', 'C</kind>'])
    expect(harmonyCandidate(name)).toBeUndefined()
})

test('只改已写入的音符或休止的标记，保留旋律、指法、实写附加音及历史', () => {
  const m = music({ ...note, fingering: 2, chord: [64], lyric: '字' }, rest)
  expect(() => markHarmony(m, -1, 'C')).toThrow('先写')
  expect(() => markHarmony(m, 2, 'C')).toThrow('先写')
  expect(() => markHarmony(m, 0, 'C/E')).toThrow('支持')
  const marked = markHarmony(m, 0, 'C')
  const replaced = markHarmony(marked, 0, 'Cm')
  expect(markHarmony(replaced, 0, 'Cm')).toBe(replaced)
  expect(marked.notes[0]).toEqual({ ...m.notes[0], harmony: 'C' })
  expect(replaced.notes[0]).toEqual({ ...m.notes[0], harmony: 'Cm' })
  expect(markHarmony(replaced, 0)).toEqual(m)
  expect(hasHarmony(m.notes)).toBe(false)
  const onRest = markHarmony(m, 1, 'C')
  expect(onRest.notes[1]).toEqual({ ...rest, harmony: 'C' })
  expect(hasHarmony(onRest.notes)).toBe(true)
  expect(onRest.notes[0]).toBe(m.notes[0])
})

test('标记定位到长音的实际分段，移除时保留同拍指法，跨拍号重排不会改时间', () => {
  const m = music({ ...note, length: 9, tieMarks: [{ tick: 7680, fingering: 3 }] })
  const marked = markHarmony(markHarmony(m, 2, 'Cm'), 1, 'C')
  expect(marked.notes[0].tieMarks).toEqual([
    { tick: 3840, harmony: 'C' },
    { tick: 7680, harmony: 'Cm', fingering: 3 },
  ])
  expect(m.notes[0].tieMarks).toEqual([{ tick: 7680, fingering: 3 }])
  expect(hasHarmony(marked.notes)).toBe(true)
  const changed = { ...marked, beats: 3 }
  const plan = compositionLayout(changed)
  expect(plan.steps.filter((s) => s.harmony).map((s) => s.start)).toEqual([4, 8])
  const removed = markHarmony(changed, 2)
  expect(compositionLayout(removed).steps.map((s) => s.start)).toEqual([0, 3, 6, 8])
  const final = markHarmony(removed, 3)
  expect(hasHarmony(final.notes)).toBe(false)
  expect(final.notes).toEqual(m.notes)
  expect(compositionLayout(final).steps.at(-1)?.fingering).toBe(3)
})

test('带和弦的长休止符复制、局部移调后仍然是休止符，删除标记不留下多余分段', () => {
  const m = music({ ...rest, length: 5 })
  const marked = markHarmony(m, 1, 'F')
  expect(markHarmony(marked, 1)).toEqual(m)
  const repeated = splicePhrase({ ...marked, cursor: 1 }, marked.notes)
  const shifted = transposePhrase(repeated, 2, false)
  const { steps } = compositionLayout(shifted)
  expect(steps.filter((s) => s.harmony).map((s) => [s.start, s.harmony])).toEqual([
    [4, 'F'],
    [9, 'G'],
  ])
  expect(steps.every((s) => s.midi === null && !s.tieIn && !s.tieOut)).toBe(true)
  expect(targets(steps, 0, steps.length - 1, 80)).toEqual([])
})

test('复杂和弦保留原文且不参与试配，只有显式移除才会删除', () => {
  const m = music({ ...note, harmony: 'C/E' })
  expect(harmonySpans(compositionLayout(m).steps)).toEqual([])
  expect(() => markHarmony(m, 0, 'C')).toThrow('暂不支持试配')
  expect(markHarmony(m, 0).notes).toEqual([note])
  expect(toXml(compositionLayout(m).steps, 80)).toContain('<bass-step>E</bass-step>')
})

test('临时和声按小节和选段截断，选段从小节中途开始时继承就近的和弦', () => {
  const steps = layout([{ ...note, harmony: 'C' }, note, { ...rest, harmony: 'Cm' }, rest, note], 4, 0)
  const major = [48, 52, 55],
    minor = [48, 51, 55]
  expect(harmonySpans(steps)).toEqual([
    { begin: 0, end: 2, midis: major },
    { begin: 2, end: 4, midis: minor },
  ])
  expect(harmonySpans(steps, 1, 2)).toEqual([
    { begin: 0, end: 1, midis: major },
    { begin: 1, end: 2, midis: minor },
  ])
  expect(harmonySpans(steps, 3, 4)).toEqual([{ begin: 0, end: 1, midis: minor }])
  expect(harmonySpans(steps, 4, 4)).toEqual([])
  for (const [a, b] of [
    [1, 0],
    [-1, 2],
    [0, 5],
  ])
    expect(harmonySpans(steps, a, b)).toEqual([])
  expect(harmonySpans([])).toEqual([])
})

test('实写附加音优先，复杂或重复标记均结束上一段，跨小节延音不重复起和声', () => {
  const steps = layout(
    [{ ...note, harmony: 'C' }, { ...note, chord: [64] }, note, { ...note, harmony: 'C9' }, note],
    4,
    0,
  )
  const midis = [48, 52, 55]
  expect(harmonySpans(steps)).toEqual([
    { begin: 0, end: 1, midis },
    { begin: 2, end: 3, midis },
  ])
  expect(harmonySpans(steps, 1, 4)).toEqual([{ begin: 1, end: 2, midis }])
  expect(harmonySpans(steps, 3, 4)).toEqual([])
  const marked = { ...note, harmony: 'C' }
  expect(harmonySpans(layout([marked, { ...marked, length: 5 }], 4, 0))).toEqual([
    { begin: 0, end: 1, midis },
    { begin: 1, end: 4, midis },
  ])
  expect(harmonySpans(layout([{ ...marked, chord: [64], length: 5 }], 4, 0))).toEqual([])
})

test('三连音按原拍点合并为一次和声，不修改曲谱、导出声部或跟谱目标', () => {
  const triplet = { ...note, length: 1 / 3, tuplet: 3 }
  const m = music(triplet, triplet, triplet)
  const before = compositionLayout(m).steps
  const marked = markHarmony(m, 0, 'C')
  const { steps } = compositionLayout(marked)
  const saved = structuredClone(steps)
  expect(harmonySpans(steps)).toEqual([{ begin: 0, end: 1, midis: [48, 52, 55] }])
  expect(harmonySpans(steps, 1, 2)).toEqual([{ begin: 0, end: 2 / 3, midis: [48, 52, 55] }])
  expect(steps).toEqual(saved)
  expect(targets(steps, 0, 2, 80)).toEqual(targets(before, 0, 2, 80))
  const xml = toXml(steps, 80)
  expect(xml.match(/<harmony>/g)).toHaveLength(1)
  expect(xml.match(/<part id=/g)).toHaveLength(1)
  expect(xml).not.toContain('<chord/>')
  expect(layout(flatten(steps), 4, 0)).toEqual(steps)
})

test('和弦修改随撤销重做写回独立草稿，入库和导出只保留真实附加音及和弦名', async () => {
  const storage: Record<string, string> = {}
  vi.stubGlobal(
    'localStorage',
    Object.assign(storage, {
      getItem: (key: string) => storage[key] ?? null,
      setItem: (key: string, value: string) => {
        storage[key] = value
      },
    }),
  )
  vi.spyOn(shelf, 'getItem').mockResolvedValue(undefined)
  const put = vi.spyOn(shelf, 'putSheetIfCurrent').mockResolvedValue(true)
  try {
    const editor = useComposition(true)
    const original = music({ ...note, chord: [64], fingering: 2 }, { ...note, length: 4 })
    editor.edit(original)
    editor.move(1, true)
    const before = editor.plan.value.steps
    const reload = () => useComposition(false, undefined, editor.draft.value.id)
    const set = (name?: string) =>
      expect(editor.edit(markHarmony(editor.music.value, 2, name))).toBe(true)
    set('C')
    set('Cmaj7')
    editor.undo()
    expect(reload().plan.value.steps[2].harmony).toBe('C')
    editor.undo(true)
    expect(reload().plan.value.steps[2].harmony).toBe('Cmaj7')
    set()
    expect(reload().plan.value.steps).toEqual(before)
    editor.undo()
    const restored = reload()
    expect(restored.music.value).toMatchObject({ cursor: 1, selected: true })
    expect(restored.plan.value.steps[2].harmony).toBe('Cmaj7')
    expect(put).not.toHaveBeenCalled()
    const saved = (await restored.save('标记校验', '练习', false))!
    expect(put).toHaveBeenCalledWith(saved, undefined)
    expect(saved.steps[0]).toMatchObject({ chord: [64], fingering: 2 })
    expect(harmonySpans(saved.steps)).toEqual([{ begin: 4, end: 5, midis: [48, 52, 55, 59] }])
    expect(targets(saved.steps, 0, 2, 80)).toEqual(targets(before, 0, 2, 80))
    const xml = partsXML(saved.steps, saved.bpm, saved.parts ?? [])
    expect(xml.match(/<part id=/g)).toHaveLength(1)
    expect(xml.match(/<chord\/>/g)).toHaveLength(1)
    expect(xml.match(/<harmony>/g)).toHaveLength(1)
    expect(xml).toContain('<kind>major-seventh</kind>')
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
