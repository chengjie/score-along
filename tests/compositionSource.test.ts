import { expect, test } from 'vitest'
import { compositionSheet } from '../src/learning/composition'
import { compositionSource } from '../src/learning/compositionSource'
import { layout } from '../src/learning/editor'
import { makeSteps } from '../src/learning/phrasing'
import type { Sheet } from '../src/learning/scoreFiles'

function sheet(steps: Sheet['steps']): Sheet {
  return {
    kind: 'sheet',
    id: 'source',
    name: '练习.musicxml',
    category: '练习',
    time: 1,
    steps,
    bpm: 104,
    star: true,
    tags: ['收藏'],
    marks: [{ left: 0, right: 0, name: '第一拍', bpm: 56, loop: true }],
    parts: [{ name: '第二声部', bpm: 108, steps }],
    breaths: [0],
    locks: { 0: 'C4' },
  }
}

test('从半小节扩至整小节，按拍位找边界，保留调号、原速、休止与歌词，独立入库', () => {
  const first = { midi: 60, length: 3 }
  const middle = { midi: 63, length: 1, chord: [67], harmony: 'E♭', lyric: '啊', fingering: 3 }
  const steps = layout([first, middle, { midi: null, length: 2 }, first], 3, 0, -3)
  steps.forEach((s) => (s.bar = 'A'))
  const source = sheet(steps)
  const before = structuredClone(source)
  const { left, right, draft } = compositionSource(source, { left: 2, right: 2 })
  expect([left, right]).toEqual([1, 2])
  expect(draft).toMatchObject({
    name: '练习 · 改编',
    category: '改编',
    music: {
      notes: [middle, { midi: null, length: 2 }],
      root: 63,
      beats: 3,
      bpm: 104,
      cursor: 2,
    },
  })
  const saved = compositionSheet(draft)
  expect(saved.id).not.toBe(source.id)
  expect(saved).toMatchObject({ marks: [], star: false, bpm: 104 })
  expect(saved.steps[0]).toMatchObject({ start: 0, offset: 0, fifths: -3, ...middle })
  for (const k of ['parts', 'breaths', 'locks', 'tags']) expect(saved).not.toHaveProperty(k)
  draft.music.notes[0].chord![0] = 69
  expect(source).toEqual(before)
})

test('导入谱中普通音和休止的连音比为 1，不妨碍复制和弦，其他比例仍需原样匹配', () => {
  const steps = layout(
    [
      { midi: 60, length: 2, harmony: 'Cmaj7' },
      { midi: null, length: 2, harmony: 'G7' },
    ],
    4,
    0,
  )
  for (const step of steps) step.tuplet = 1
  const { draft } = compositionSource(sheet(steps))
  expect(draft.music.notes.map((n) => n.harmony)).toEqual(['Cmaj7', 'G7'])
  steps[1].tuplet = 5
  expect(() => compositionSource(sheet(steps))).toThrow('节奏或谱面标记')
})

test('延音链两端自动扩展整小节，跨线仅起音一次，后续指法与和弦标记保留', () => {
  const steps = layout(
    [
      { midi: 62, length: 12 },
      { midi: 60, length: 4 },
    ],
    4,
    0,
  )
  steps[1].harmony = 'D'
  steps[2].fingering = 2
  const { left, right, draft } = compositionSource(sheet(steps), { left: 1, right: 1 })
  expect([left, right]).toEqual([0, 2])
  expect(draft.music.notes).toHaveLength(1)
  expect(compositionSheet(draft).steps).toEqual(steps.slice(0, 3))
})

test('跨小节圆滑线和小节内三连音以整组复制，拍长不量化为八分音符', () => {
  const steps = layout(
    [
      { midi: 62, length: 4, slur: '连奏起' },
      { midi: 63, length: 3, slur: '连奏止' },
      ...Array.from({ length: 3 }, () => ({ midi: 64, length: 1 / 3, tuplet: 3 })),
      { midi: 62, length: 4 },
    ],
    4,
    0,
  )
  const { left, right, draft } = compositionSource(sheet(steps), { left: 3, right: 3 })
  expect([left, right]).toEqual([0, 4])
  expect(compositionSheet(draft).steps).toEqual(steps.slice(0, 5))
})

test('弱起、变拍、变调、不支持的拍号按原小节提示，不能默认为 4/4', () => {
  const pickup = makeSteps([[60, 1]])
  const other = makeSteps([[61, 4]])
  other[0] = { ...other[0], start: 1, bar: '2' }
  const source = sheet([...pickup, ...other])
  expect(() => compositionSource(source)).toThrow('第 1 小节为弱起')
  expect(compositionSource(source, { left: 1, right: 1 }).draft.music.notes).toHaveLength(1)
  const steps = makeSteps([
    [60, 4],
    [60, 4],
  ])
  steps[1].beats = 3
  expect(() => compositionSource(sheet(steps))).toThrow('第 2 小节变拍')
  steps[1].beats = 4
  steps[1].fifths = 2
  expect(() => compositionSource(sheet(steps))).toThrow('第 2 小节变调')
  steps[0].beats = 6
  steps[0].unit = 0.5
  expect(() => compositionSource(sheet(steps))).toThrow('第 1 小节为 6/8 拍')
})

test('不完整的末小节可复制，无法精确表示的时值会提示原小节', () => {
  const steps = makeSteps([
    [60, 4],
    [61, 1.25],
  ])
  expect(compositionSource(sheet(steps)).draft.music.notes[1].length).toBe(1.25)
  steps[1].length = 1 / 7
  expect(() => compositionSource(sheet(steps))).toThrow('第 2 小节')
  expect(() => compositionSource(sheet(steps), { left: 0, right: 2 })).toThrow('找不到选段')
})
