import { describe, expect, it } from 'vitest'
import type { VocalNote } from '../src/learning/vocalImport'
import { phraseSupport } from '../src/learning/vocalPhraseSupport'

function phrase(offset: number, midi: number, scale = 1): VocalNote[] {
  return [59, 66, 63, midi, 61, 69, 64].map((pitch, i) => ({
    start: offset + 0.4 * i * scale,
    end: offset + (0.4 * i + 0.3) * scale,
    midi: pitch,
    risk: 'pass',
  }))
}

function decorate(notes: VocalNote[], before: number) {
  const end = notes[before].start
  notes.splice(before, 0, { start: end - 0.1, end, midi: 70, risk: 'check' })
  return notes
}

describe('局部乐句的独立音高证据', () => {
  it('以目标起音为参照，容忍变速和轻微节奏差，查询音高不影响匹配', () => {
    const notes = [...phrase(0, 82), ...phrase(14, 66, 1.2)]
    notes[3].risk = 'check'
    notes[9].start += 0.08
    const before = structuredClone(notes)
    expect(phraseSupport(notes)).toEqual(new Map([[3, 66]]))
    expect(notes).toEqual(before)
    notes[3].midi = 58
    expect(phraseSupport(notes)).toEqual(new Map([[3, 66]]))
  })

  it.each([1, 2, 3, 4, 5, 6])('容忍任一侧多出一个装饰音（位置 %i）', (k) => {
    const a = phrase(0, 65)
    const b = decorate(phrase(12, 65), k)
    const index = k <= 3 ? 4 : 3
    a[3].risk = 'check'
    expect(phraseSupport([...a, ...b]).get(3)).toBe(65)
    a[3].risk = 'pass'
    b[index].risk = 'high'
    expect(phraseSupport([...a, ...b]).get(7 + index)).toBe(65)
  })

  it('未分级、待核对、经自动修改的音符不能投票', () => {
    const a = phrase(0, 65)
    const b = phrase(12, 66)
    for (const change of [
      { risk: undefined, confidence: 1 },
      { risk: 'check' },
      { risk: 'high' },
      { auto: 'octave' },
      { auto: 'pitch' },
      { auto: 'timing' },
      { review: 'backing' },
      { midi: 65.5 },
    ] as const) {
      const source = [...b]
      source[3] = { ...b[3], ...change }
      expect(phraseSupport([...a, ...source]).has(3)).toBe(false)
    }
  })

  it('不同乐段的投票有冲突时拒绝多数表决', () => {
    const notes = [
      ...phrase(0, 64),
      ...phrase(8, 66),
      ...phrase(16, 66),
      ...decorate(phrase(24, 67), 3),
    ]
    notes[3].risk = 'check'
    expect(phraseSupport(notes).has(3)).toBe(false)
    notes[25].risk = 'check'
    expect(phraseSupport(notes).get(3)).toBe(66)
  })

  it('同一目标跳过不同装饰音后投票仍需一致', () => {
    const target = decorate(phrase(0, 62), 2)
    target[4].risk = 'check'
    target[3].end = target[3].start + 0.12
    const first = phrase(8, 64)
    first[2].end = first[2].start + 0.12
    const second = phrase(16, 65)
    second[2] = { ...target[2], start: 16.7, end: 16.8 }
    expect(phraseSupport([...target, ...first]).get(4)).toBe(64)
    expect(phraseSupport([...target, ...second]).get(4)).toBe(65)
    expect(phraseSupport([...target, ...first, ...second]).has(4)).toBe(false)
  })

  it('拒绝变奏、替换节拍、重叠、断句和不完整的参照', () => {
    const a = phrase(0, 65)
    const changes = [
      (b: VocalNote[]) => b[6].midi++,
      (b: VocalNote[]) => (b[3].start += 0.2),
      (b: VocalNote[]) => (b[4].end -= 0.2),
      (b: VocalNote[]) => (b[2].end = b[3].start + 0.01),
      (b: VocalNote[]) => (b[3].end = Infinity),
      (b: VocalNote[]) => (b[5].start = NaN),
      (b: VocalNote[]) => {
        for (const n of b.slice(4)) {
          n.start += 1.3
          n.end += 1.3
        }
      },
      (b: VocalNote[]) => decorate(decorate(b, 5), 1),
    ]
    for (const change of changes) {
      const b = phrase(15, 66)
      change(b)
      expect(phraseSupport([...a, ...b]).has(3)).toBe(false)
    }
    expect(phraseSupport([...a, ...phrase(4, 66)]).size).toBe(0)
    expect(phraseSupport([...a, ...phrase(15, 66, 1.4)]).size).toBe(0)
    expect(phraseSupport([...a, ...phrase(15, 66).slice(0, 6)]).size).toBe(0)
    expect(phraseSupport([]).size).toBe(0)
  })

  it('长时间循环的密集音型不作参照', () => {
    const loop: VocalNote[] = Array.from({ length: 5000 }, (_, i) => ({
      start: i * 0.12,
      end: i * 0.12 + 0.1,
      midi: 60 + (i % 5),
      risk: 'pass',
    }))
    expect(phraseSupport(loop).size).toBe(0)
  })
})
