import { describe, expect, it } from 'vitest'
import type { VocalNote } from '../src/learning/vocalImport'
import { repeatedPitches } from '../src/learning/vocalRepeats'

function phrase(offset: number, midi: number, scale = 1): VocalNote[] {
  const starts = [0, 0.38, 0.64, 1.2, 1.54, 2, 2.48]
  return [64, 60, 67, midi, 64, 62, 60].map((pitch, i) => ({
    midi: pitch,
    start: offset + starts[i] * scale,
    end: offset + (starts[i] + 0.21) * scale,
    confidence: 0.9,
  }))
}

describe('重复旋律提供独立的音高证据', () => {
  it('忽略目标音高，允许轻微的节奏变化，不改写输入', () => {
    const notes = [...phrase(0, 80), ...phrase(20, 68, 1.05)]
    notes[3].risk = 'high'
    notes[10].risk = 'pass'
    notes[10].confidence = 0.45
    notes[13].start += 0.02
    const before = structuredClone(notes)
    expect(repeatedPitches(notes)).toEqual(new Map([[3, 68]]))
    expect(notes).toEqual(before)
  })

  it('前后参照地位相同，未分级时必须有足够的原始置信度', () => {
    const notes = [...phrase(0, 68), ...phrase(20, 69), ...phrase(40, 68)]
    notes[3].confidence = 0.64
    notes[10].confidence = undefined
    notes[17].confidence = 0.65
    expect(repeatedPitches(notes)).toEqual(
      new Map([
        [3, 68],
        [10, 68],
      ]),
    )
    notes[17].risk = 'check'
    expect(repeatedPitches(notes).size).toBe(0)
    notes[3].confidence = 0.8
    expect(repeatedPitches(notes).get(17)).toBe(68)
  })

  it('多个可靠参照不一致时拒绝多数表决', () => {
    const notes = [...phrase(0, 70), ...phrase(15, 68), ...phrase(30, 67), ...phrase(60, 68)]
    notes[3].confidence = 0.2
    expect(repeatedPitches(notes).has(3)).toBe(false)
    notes[17].confidence = 0.2
    expect(repeatedPitches(notes).get(3)).toBe(68)
  })

  it('排除临近动机、重叠窗口、单音和过度循环', () => {
    expect(repeatedPitches([...phrase(0, 66), ...phrase(3, 66)]).size).toBe(0)
    const loop = Array.from({ length: 10 }, (_, i) => ({
      start: i * 0.5,
      end: i * 0.5 + 0.4,
      midi: 60 + (i % 3),
      confidence: 1,
    }))
    expect(repeatedPitches(loop).size).toBe(0)
    const flat = [...phrase(0, 67), ...phrase(30, 67)].map((n) => ({ ...n, midi: 67 }))
    expect(repeatedPitches(flat).size).toBe(0)
    const many = Array.from({ length: 60 }, (_, i) => phrase(i * 9, 67)).flat()
    expect(repeatedPitches(many).size).toBe(0)
  })

  it('两侧上下文、起音节奏、持续时长和停顿都须匹配', () => {
    const match = (change: (notes: VocalNote[]) => void) => {
      const candidate = phrase(30, 67)
      change(candidate)
      expect(repeatedPitches([...phrase(0, 69), ...candidate]).has(3)).toBe(false)
    }
    match((p) => p[0].midi++)
    match((p) => p[6].midi++)
    match((p) => {
      p[4].start += 0.18
      p[4].end += 0.18
    })
    match((p) => (p[5].end += 0.2))
    match((p) => (p[6].start = NaN))
    match((p) => (p[3].midi = 61.7))
    match((p) => (p[6].end = Infinity))
    match((p) => (p[2].end = p[3].start + 0.03))
    match((p) => {
      for (const n of p.slice(4)) {
        n.start += 1.5
        n.end += 1.5
      }
    })
    expect(repeatedPitches([...phrase(0, 69), ...phrase(30, 67, 1.33)]).size).toBe(0)
    expect(repeatedPitches([]).size).toBe(0)
  })
})
