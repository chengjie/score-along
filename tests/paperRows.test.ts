import { describe, expect, it } from 'vitest'
import { makeSteps } from '../src/learning/phrasing'
import { notePositions, paperRows, paperColumns, startsMeasure } from '../src/learning/paperRows'
import { catalog, edition } from '../src/learning/repertoire'

const lines = [true, true, true] as const
const theme = edition(catalog[0]).steps

describe('纸谱换行', () => {
  it('按可用宽度整小节换行，每行包含首尾两个索引', () => {
    expect(paperRows(theme, 850, lines)).toEqual([
      { start: 0, end: 13 },
      { start: 14, end: 27 },
      { start: 28, end: 41 },
    ])
    const narrow = paperRows(theme, 640, lines)
    expect(narrow.map(({ start }) => theme[start].bar)).toEqual(['1', '4', '7', '10'])
    expect(paperRows([], 850, lines)).toEqual([])
  })

  it('每行最多五小节时，十二小节按四小节分句，六小节分成两行各三小节', () => {
    const starts = (steps: typeof theme, width: number) =>
      paperRows(steps, width, lines).map(({ start }) => steps[start].bar)
    expect(starts(theme.slice(0, 18), 1024)).toEqual(['1'])
    expect(starts(theme, 1024)).toEqual(['1', '5', '9'])
    expect(starts(theme.slice(0, 21), 1024)).toEqual(['1', '4'])
    // Keep the next phrase visible when a wide system already fits six bars.
    expect(starts(theme, 1200)).toEqual(['1', '7'])
  })

  it('长短音混排优先按四小节成行，放大后减少每行小节数，保留所有起音', () => {
    const phrase = [1, 1, 1, 0.75, 0.25, 2, 2, 0.75, 0.25, 2, 0.75, 0.25, 4]
    const steps = makeSteps(
      [...phrase, ...phrase].map((duration) => [60, duration]),
      4,
      -1,
    )
    const before = structuredClone(steps)
    expect(paperRows(steps, 930, lines)).toEqual([
      { start: 0, end: 12 },
      { start: 13, end: 25 },
    ])
    const narrow = paperRows(steps, 680, lines)
    expect(narrow.map(({ start }) => steps[start].bar)).toEqual(['1', '3', '5', '7'])
    expect(steps).toEqual(before)
    const sparse = makeSteps(Array.from({ length: 16 }, () => [60, 4]))
    expect(paperRows(sparse, 1024, lines).map((row) => row.start)).toEqual([0, 4, 8, 12])
  })

  it('连续十六分音符单独成行，避免压缩同拍号长音小节', () => {
    const lengths = [4, 4, ...Array(16).fill(0.25), 4, 4]
    const steps = makeSteps(lengths.map((length) => [60, length]))
    expect(paperRows(steps, 1100, lines)).toEqual([
      { start: 0, end: 1 },
      { start: 2, end: 17 },
      { start: 18, end: 19 },
    ])
  })

  it('长谱的首尾连续且每个小节仅出现一次', () => {
    const steps = Array.from({ length: 5000 }, (_, i) => ({
      ...theme[0],
      start: i * 4,
      length: 4,
      bar: String(i + 1),
    }))
    const rows = paperRows(steps, 1024, lines)
    expect(rows[0].start).toBe(0)
    expect(rows.at(-1)?.end).toBe(steps.length - 1)
    expect(
      rows.every(({ start, end }, i) => start === (rows[i - 1]?.end ?? -1) + 1 && end >= start),
    ).toBe(true)
  })

  it('弱起和重复的小节编号按拍内位置识别', () => {
    const steps = [theme[3], ...theme.slice(4, 14)].map((s) => ({ ...s, bar: '1' }))
    const rows = paperRows(steps, 325, lines)
    expect(rows).toEqual([
      { start: 0, end: 3 },
      { start: 4, end: 7 },
      { start: 8, end: 10 },
    ])
  })

  it('单个过长小节按连续三连音分组，保留休止和跨行延音', () => {
    const steps = makeSteps(
      Array.from({ length: 96 }, (_, i) => [i < 3 ? null : 60, 1 / 3]),
      64,
    )
    for (const s of steps) s.tuplet = 3
    steps[8].tieOut = steps[9].tieIn = true
    const rows = paperRows(steps, 570, lines)
    expect(rows[0]).toEqual({ start: 0, end: 8 })
    expect(rows.every(({ start, end }) => start % 3 === 0 && (end + 1) % 3 === 0)).toBe(true)
    expect(rows.flatMap(({ start, end }) => steps.slice(start, end + 1))).toEqual(steps)
    expect(paperRows(steps, 0, lines)).toHaveLength(32)
  })

  it('单行翻页后按本页音符分配宽度，页首保留谱号，密集页允许横滚', () => {
    const steps = theme.map(() => theme[0])
    const page = [[10], [11], [12, 13, 14, 15, 16], [17, 18, 19]]
    const local = page.map((group) => group.map((i) => i - 10))
    for (const width of [710, 949]) {
      const columns = paperColumns(steps, page, width, lines)
      expect(columns).toEqual(paperColumns(steps.slice(10, 20), local, width, lines))
      expect(columns.reduce((sum, x) => sum + x, 0)).toBeCloseTo(width)
      expect(columns[0]).toBeGreaterThan(columns[1])
      expect(columns[2]).toBeGreaterThan(columns[0])
    }
    const minimum = paperColumns(steps, page, 0, lines)
    expect(paperColumns(steps, page, 360, lines)).toEqual(minimum)
    const cancelled = paperColumns(steps, page, 949, lines, 210)
    expect(cancelled[0]).toBeGreaterThanOrEqual(210)
    expect(cancelled.reduce((sum, x) => sum + x, 0)).toBeCloseTo(949)
  })

  it('不同谱种按内容分配宽度，留出调拍号、和弦和临时记号空间', () => {
    const steps = theme.slice(0, 7)
    const altered = steps.map((s) => ({ ...s, fifths: -6, chord: [61, 70] }))
    expect(paperRows(steps, 490, lines)).toHaveLength(1)
    expect(paperRows(altered, 490, lines)).toHaveLength(2)
    expect(paperRows(altered, 490, [false, true, true])).toHaveLength(1)
    const columns = paperColumns(
      altered,
      [
        [0, 1, 2, 3],
        [4, 5, 6],
      ],
      720,
      lines,
    )
    expect(columns[0] + columns[1]).toBeCloseTo(720)
    expect(columns[0]).toBeGreaterThan(columns[1] + 100)
    expect(startsMeasure({ ...steps[1], clef: 'bass' }, steps[0])).toBe(true)
  })
})

describe('按时值分配横向空间', () => {
  const spaces = (lengths: number[]) =>
    lengths.map((length) => ({
      length,
      left: 24,
      right: 24,
      extra: length === 2 ? 1 : 0,
    }))
  it('同为四拍的小节在空间充足时拥有同样的谱面宽度，密集小节保留最低宽度', () => {
    const steps = makeSteps([1, 1, 1, 0.75, 0.25, 2, 2].map((length) => [60, length]))
    const groups = [
      [0, 1, 2, 3, 4],
      [5, 6],
    ]
    const numbers = [false, true, true]
    expect(paperColumns(steps, groups, 800, numbers)).toEqual([400, 400])
    const cramped = paperColumns(steps, groups, 360, numbers)
    expect(cramped[0]).toBeGreaterThanOrEqual(5 * 48)
    expect(cramped[0] + cramped[1]).toBeCloseTo(360)
  })
  it('按实测谱号和调拍号留白，普通附点小节可以收紧间距以对齐长音小节', () => {
    const steps = makeSteps([1, 1, 1, 0.75, 0.25, 2, 2, 4].map((length) => [60, length]))
    const sizes = paperColumns(steps, [[0, 1, 2, 3, 4], [5, 6], [7]], 735, lines, 0, [89, 8, 8])
    expect(sizes).toEqual([299, 218, 218])
  })

  it('弱起、变拍和不完整小节按原时值分配音乐区域', () => {
    const steps = makeSteps([1, 4, 3].map((length) => [60, length]))
    steps[1].offset = steps[2].offset = 0
    steps[2].beats = 3
    const groups = [[0], [1], [2]]
    expect(paperColumns(steps, groups, 1050, lines, 0, [80, 8, 42])).toEqual([195, 468, 387])
  })

  it('跟谱时各小节共用整拍基准，末拍细分只在局部让位，隐藏简谱仍按第一拍放置全音符', () => {
    const positions = (lengths: number[]) => notePositions(spaces(lengths), 480, 1)
    const quarters = positions([1, 1, 1, 1]).map((p) => p.x)
    const halves = positions([2, 2]).flatMap(({ x, stride }) => [x, x + stride!])
    expect(quarters).toEqual([60, 180, 300, 420])
    expect(halves).toEqual(quarters)
    expect(positions([4])[0].x).toBe(quarters[0])
    const dotted = positions([1, 1, 1, 0.75, 0.25]).map(({ x }) => x)
    expect(dotted.slice(0, 3)).toEqual(quarters.slice(0, 3))
    expect(dotted[4] - dotted[3]).toBeGreaterThanOrEqual(48)
    expect(dotted[4]).toBeLessThanOrEqual(456)
    expect(positions([0.75, 0.25, 1, 2]).map((p) => p.x)).toEqual([60, 132, 180, 300])
  })

  it('6/8 的起音按八分音符拍位对齐，增时线仍然间隔两个八分音符', () => {
    const notes = notePositions(spaces([0.5, 0.5, 0.5, 0.5, 0.5, 0.5]), 360, 0.5)
    const held = notePositions(spaces([1, 2]), 360, 0.5)
    expect(notes.map(({ x }) => x)).toEqual([30, 90, 150, 210, 270, 330])
    expect(held[0].x).toBe(notes[0].x)
    expect(held[1].x).toBe(notes[2].x)
    expect(held[1].x + held[1].stride!).toBe(notes[4].x)
  })
  it('二分音符的数字和延长线分别落在四个拍位，单个无增时线的符号仍居中', () => {
    const held = notePositions(spaces([2, 2]), 320)
    expect(held).toEqual([
      { x: 40, stride: 80 },
      { x: 200, stride: 80 },
    ])
    expect(notePositions(spaces([4]), 320)[0].x).toBe(160)
    const long = notePositions([{ length: 4, left: 24, right: 52, extra: 3 }], 320)
    expect(long).toEqual([{ x: 40, stride: 80 }])
    const narrow = notePositions(spaces([2, 2]), 96)
    expect(narrow[1].x + narrow[1].stride! + 7).toBeLessThan(96)
  })
  it('按起音间距排附点和切分，过密时仍给每个音留出点击宽度', () => {
    const rhythm = spaces([1, 1, 1, 0.75, 0.25])
    const dots = notePositions(rhythm, 800)
    expect(dots[3].x - dots[2].x).toBeCloseTo(200)
    expect(dots[4].x - dots[3].x).toBeCloseTo(150)
    const syncopation = notePositions(spaces([0.5, 1, 0.5, 2]), 400)
    expect(syncopation.map((p) => p.x)).toEqual([50, 100, 200, 250])
    const dense = notePositions(rhythm, 268)
    expect(dense[0].x).toBeGreaterThanOrEqual(24)
    expect(dense.at(-1)!.x).toBeCloseTo(244, 7)
    for (let i = 1; i < dense.length; i++)
      expect(dense[i].x - dense[i - 1].x).toBeGreaterThanOrEqual(48 - 1e-7)
  })
})
