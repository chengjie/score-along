import { describe, expect, it } from 'vitest'
import { estimatedLines, measureLines, paperWindow } from '../src/learning/paperWindow'
import { firstIndex, rowForNote, visibleLines } from '../src/learning/reading'

describe('长谱行定位', () => {
  it('按全谱索引定位首尾、单音行与空隙，超界不选中任何行', () => {
    const rows = [
      { start: 0, end: 12 },
      { start: 13, end: 13 },
      { start: 15, end: 20 },
    ]
    expect([-1, 0, 12, 13, 14, 15, 20, 21].map((n) => rowForNote(rows, n))).toEqual([
      -1, 0, 0, 1, -1, 2, 2, -1,
    ])
    expect(rowForNote([], 0)).toBe(-1)
  })

  it('深处跳转的探测次数随行数对数增长', () => {
    let calls = 0
    expect(
      firstIndex(5000, (i) => {
        calls++
        return i >= 4989
      }),
    ).toBe(4989)
    expect(calls).toBeLessThanOrEqual(13)
    expect(firstIndex(5000, () => false)).toBe(5000)
  })

  it('部分露出的行参与渲染，页码和手动翻页锚点只计算可读区域', () => {
    const boxes = estimatedLines(10, 100)
    expect(visibleLines(boxes, 90, 225)).toEqual({ first: 0, last: 3, start: 1, end: 2 })
    expect(visibleLines(boxes, 82, 236)).toEqual({ first: 0, last: 3, start: 0, end: 3 })
    expect(visibleLines(boxes, 100, 100)).toEqual({ first: 1, last: 1, start: 1, end: 1 })
    expect(visibleLines(boxes, 999, 100).start).toBe(9)
  })
})

describe('变高谱行窗口', () => {
  it('短谱全部显示，长谱保留前后缓冲，跳到末尾不会越界', () => {
    expect(paperWindow([], 0, 0)).toEqual({ from: 0, to: 0, above: 0, below: 0 })
    expect(paperWindow(estimatedLines(16, 100), 3, 5)).toEqual({ from: 0, to: 16, above: 0, below: 0 })
    const boxes = estimatedLines(5000, 100)
    expect(paperWindow(boxes, 0, 2)).toEqual({ from: 0, to: 7, above: 0, below: 499300 })
    expect(paperWindow(boxes, 4999, 5002)).toEqual({ from: 4995, to: 5000, above: 499500, below: 0 })
  })

  it('反复滚动、缩放和重新测量后与完整累加行高一致，隐藏时保留有效值', () => {
    const heights = Array(80).fill(110)
    const boxes = estimatedLines(heights.length, 110)
    for (const first of [0, 48, 10, 25, 48, 77, 0]) {
      const range = paperWindow(boxes, first, first + 2)
      const { from, to } = range
      const readings = heights.slice(from, to).map((_, i) => [0, 87.25, 124, NaN, 99.5, 188][i % 6])
      measureLines(boxes, from, readings)
      measureLines(boxes, from, readings)
      readings.forEach((height, i) => {
        if (height > 0) heights[from + i] = height
      })
      let y = 0
      expect(boxes).toEqual(heights.map((height) => ({ top: y, bottom: (y += height) })))
      expect(paperWindow(boxes, first, first + 2)).toEqual(range)
      expect(range.above + heights.slice(from, to).reduce((a, b) => a + b, 0) + range.below).toBe(y)
    }
  })
})
