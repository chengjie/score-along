import { describe, expect, it } from 'vitest'
import type { VocalNote } from '../src/learning/vocalImport'
import { warpedPhraseSupport } from '../src/learning/vocalWarp'

function phrase(offset: number, center: number, scale = 1): VocalNote[] {
  return Array.from({ length: 11 }, (_, k) => ({
    start: offset + k * 0.42 * scale,
    end: offset + (k * 0.42 + 0.31) * scale,
    midi: k === 5 ? center : 56 + ((k * 7) % 17),
    risk: 'pass',
  }))
}

describe('有界乐句时间规整', () => {
  it('同一次对齐允许一侧缺音、另一侧加装饰音和整体变速，独立于目标音高', () => {
    const a = phrase(0, 79)
    const b = phrase(21, 67, 1.16)
    const end = b[7].start
    b.splice(7, 0, { start: end - 0.1, end, midi: 45, risk: 'check' })
    b.splice(3, 1)
    a[5].risk = 'check'
    const notes = [...a, ...b]
    const before = structuredClone(notes)
    expect(warpedPhraseSupport(notes).get(5)).toBe(67)
    expect(notes).toEqual(before)
    a[5].midi = 33
    expect(warpedPhraseSupport(notes).get(5)).toBe(67)
    a[5].risk = 'pass'
    b[4].risk = 'high'
    expect(warpedPhraseSupport(notes).get(15)).toBe(33)
  })

  it('跟随局部延长的发音，区分换音与断句', () => {
    const a = phrase(0, 64)
    const b = phrase(18, 72, 0.9)
    b[5].end += 0.12
    for (const n of b.slice(6)) {
      n.start += 0.12
      n.end += 0.12
    }
    expect(warpedPhraseSupport([...a, ...b]).get(5)).toBe(72)
    b[6].midi++
    expect(warpedPhraseSupport([...a, ...b]).has(5)).toBe(false)
    b[6].midi--
    for (const n of b.slice(6)) {
      n.start += 1.2
      n.end += 1.2
    }
    expect(warpedPhraseSupport([...a, ...b]).has(5)).toBe(false)
  })

  it('乐句边缘至少保留两侧各两个、总计六个匹配的独立起音', () => {
    const a = phrase(0, 64).slice(3)
    const b = phrase(14, 69)
    a[2].risk = 'check'
    expect(warpedPhraseSupport([...a, ...b]).get(2)).toBe(69)
    expect(warpedPhraseSupport([...a, ...b.slice(0, 9)]).has(2)).toBe(false)
    expect(warpedPhraseSupport([...a.slice(1), ...b]).has(1)).toBe(false)
  })

  it('未分级、自动修改、音高无效和存疑的来源均不能投票', () => {
    const a = phrase(0, 73)
    a[5].risk = 'check'
    for (const change of [
      { risk: undefined, confidence: 1 },
      { risk: 'check' },
      { risk: 'high' },
      { auto: 'pitch' },
      { auto: 'timing' },
      { auto: 'octave' },
      { review: 'backing' },
      { midi: 72.5 },
    ] as const) {
      const b = phrase(17, 67)
      Object.assign(b[5], change)
      expect(warpedPhraseSupport([...a, ...b]).has(5)).toBe(false)
    }
  })

  it('没有独立来源时不自证，有冲突时不以多数决定', () => {
    const a = phrase(0, 64)
    const b = phrase(18, 65)
    const c = phrase(32, 65)
    const d = phrase(48, 67)
    a[5].risk = 'check'
    expect(warpedPhraseSupport(a).size).toBe(0)
    expect(warpedPhraseSupport([...a, ...b, ...c]).get(5)).toBe(65)
    expect(warpedPhraseSupport([...a, ...b, ...c, ...d]).has(5)).toBe(false)
    d[5].auto = 'pitch'
    expect(warpedPhraseSupport([...a, ...b, ...c, ...d]).get(5)).toBe(65)
  })

  it('拒绝重叠、异常时间和高度重复的音型', () => {
    const a = phrase(0, 71)
    const b = phrase(14, 70)
    b[4].end = b[5].start + 0.03
    expect(warpedPhraseSupport([...a, ...b]).has(5)).toBe(false)
    b[4].end = NaN
    expect(warpedPhraseSupport([...a, ...b]).has(5)).toBe(false)
    const loop: VocalNote[] = Array.from({ length: 5000 }, (_, k) => ({
      start: k * 0.12,
      end: k * 0.12 + 0.1,
      midi: 60 + (k % 7),
      risk: 'pass',
    }))
    expect(warpedPhraseSupport(loop).size).toBe(0)
  })
})
