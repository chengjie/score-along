import { describe, expect, it } from 'vitest'
import { fingerings, hasFingering, harp, scoreFingerings, type Reed } from '../src/music'
import type { Step } from '../src/learning/score'
import { routeKey, suggested } from '../src/learning/scoreFiles'

// Only the pitch and ties participate in route selection. No playback.
function input(...pitches: (number | null)[]): Step[] {
  return pitches.map((midi, i) => ({ midi, bar: String(i + 1), tieIn: false, tieOut: false }) as Step)
}
function sustain(midi: number, n: number) {
  return input(...Array(n).fill(midi)).map((s, i) => ({ ...s, tieIn: i > 0, tieOut: i < n - 1 }))
}
const keys = (routes: (Reed | null)[]) => routes.map((r) => r && routeKey(r))

describe.each([false, true])('12 孔 Solo · 末孔 D7 = %s', (topD) => {
  // Independent lookup by physical row, including every duplicate reed.
  const rows = [
    [60, 64, 67, 72, 72, 76, 79, 84, 84, 88, 91, 96],
    [62, 65, 69, 71, 74, 77, 81, 83, 86, 89, 93, 95],
    [61, 65, 68, 73, 73, 77, 80, 85, 85, 89, 92, 97],
    [63, 66, 70, 72, 75, 78, 82, 84, 87, 90, 94, topD ? 98 : 96],
  ]
  const all = rows.flatMap((row, i) =>
    row.map((midi, j) => ({
      midi,
      reed: { hole: j + 1, draw: i % 2 === 1, slide: i >= 2 },
    })),
  )

  it('逐一核对 48 个吹吸推键组合，锁位和惯用指法均能选中每个等音位置', () => {
    expect(new Set(all.map(({ reed }) => routeKey(reed))).size).toBe(48)
    for (const { midi, reed } of all) {
      expect(harp(reed, topD)).toBe(midi)
      const key = routeKey(reed)
      expect(suggested(input(midi), topD, { 0: key })).toEqual([reed])
      expect(suggested(input(midi), topD, {}, { [midi]: key })).toEqual([reed])
      expect(suggested(sustain(midi, 3), topD, { 2: key })).toEqual([reed, reed, reed])
    }
  })

  it('逐个 MIDI 音高反查，推荐只来自当前配置，无法演奏时留空', () => {
    for (let midi = 0; midi < 128; midi++) {
      const expected = all
        .filter((x) => x.midi === midi)
        .map((x) => routeKey(x.reed))
        .sort()
      expect(hasFingering(midi, topD)).toBe(expected.length > 0)
      expect(keys(fingerings(midi, topD)).sort()).toEqual(expected)
      const [r] = suggested(input(midi), topD)
      if (!expected.length) expect(r).toBeNull()
      else expect(expected).toContain(routeKey(r!))
    }
  })
})

it('跨小节延音只用一套指法，忽略无效锁，对冲突锁按最先有效的锁定位置处理', () => {
  const steps = sustain(72, 4)
  const locks = { 0: '12-1-1', 1: '4-1-1', 2: '5-0-0' }
  const habits = { 72: '4-0-0' }
  const before = structuredClone({ steps, locks, habits })
  expect(keys(suggested(steps, false, locks, habits))).toEqual(Array(4).fill('4-1-1'))
  expect({ steps, locks, habits }).toEqual(before)
})

it('重复起音沿用同音锁，有不同明确锁定时只在下一次起音换位', () => {
  const steps = [...sustain(72, 2), ...sustain(72, 2)]
  expect(keys(suggested(steps, false, { 3: '5-0-0' }, { 72: '4-1-1' }))).toEqual(Array(4).fill('5-0-0'))
  expect(keys(suggested(steps, false, { 0: '4-1-1', 3: '5-0-0' }))).toEqual([
    '4-1-1',
    '4-1-1',
    '5-0-0',
    '5-0-0',
  ])
})

it('锁定优先于惯用，惯用优先于更短的换孔路径，无可靠设置时再优化换孔', () => {
  const steps = input(71, 72, 71)
  expect(keys(suggested(steps, false))[1]).toBe('4-0-0')
  expect(keys(suggested(steps, false, { 1: '9-0-0' }, { 72: '5-0-0' }))[1]).toBe('5-0-0')
  expect(keys(suggested(steps, false, { 1: '4-1-1' }, { 72: '5-0-0' }))[1]).toBe('4-1-1')
  expect(keys(suggested(steps, false, { 1: 'bad' }, { 72: '1-0-1' }))[1]).toBe('4-0-0')
  expect(keys(suggested(input(74, 72, 74), false))[1]).toBe('5-0-0')
})

it('C 调演奏中音 1 固定五孔吹，切回原调保留原来的同音选择', () => {
  const steps = input(71, 72, 72, 71, 84)
  const locks = { 1: '4-1-1', 4: '9-0-0' }
  const habits = { 72: '4-0-0' }
  for (const topD of [false, true]) {
    const fixed = keys(suggested(steps, topD, locks, habits, true))
    expect(fixed.slice(1, 3)).toEqual(['5-0-0', '5-0-0'])
    expect(fixed[4]).toBe('9-0-0')
    expect(keys(suggested(steps, topD, locks, habits))[1]).toBe('4-1-1')
  }
})

it('切换末孔不采纳旧配置中已换音的指法，休止与超音域阻断同音指法传递', () => {
  const locks = { 0: '12-1-1', 1: '12-1-1' }
  expect(keys(suggested(input(96, 98), false, locks))).toEqual(['12-1-1', null])
  expect(keys(suggested(input(96, 98), true, locks))).toEqual(['12-0-0', '12-1-1'])
  for (const gap of [null, 59, 72.5, 99, NaN]) {
    expect(keys(suggested(input(72, gap, 72), false, { 0: '4-0-0', 1: '4-1-1' }))).toEqual([
      '4-0-0',
      null,
      '5-0-0',
    ])
  }
  expect(suggested([], true)).toEqual([])
})

it('导入的延音元数据即使损坏也不把指法套在另一个音高上', () => {
  const steps = sustain(72, 3)
  steps[1].midi = 73
  const routes = suggested(steps, false, { 0: '4-1-1', 1: '4-1-1' })
  expect(routes.map((r) => harp(r!))).toEqual(steps.map((s) => s.midi))
})

it('修改或排序返回的指法不污染下一次反查和两种末孔配置', () => {
  const choices = fingerings(72, false)
  choices[0].hole = 12
  choices.pop()
  expect(scoreFingerings(72, false)[0].hole).toBe(5)
  for (const topD of [false, true]) {
    expect(keys(fingerings(72, topD))).toEqual(['4-0-0', '4-1-1', '5-0-0'])
    expect(hasFingering(98, topD)).toBe(topD)
    expect(hasFingering(NaN, topD)).toBe(false)
    expect(hasFingering(72.1, topD)).toBe(false)
  }
})
