import { describe, expect, it } from 'vitest'
import { makeSteps } from '../src/learning/phrasing'
import { paperRows, paperColumns, startsMeasure } from '../src/learning/paperRows'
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
