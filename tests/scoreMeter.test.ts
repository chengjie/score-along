import { describe, expect, it } from 'vitest'
import { scoreMeter } from '../src/learning/scoreMeter'
import type { Step } from '../src/learning/score'

// Silent measures keep these timing checks independent of pitch, audio and DOM.
function measures(...bars: [number, number, number[], string?][]) {
  let start = 0
  return bars.flatMap(([beats, unit, durations, bar]) => {
    let offset = 0
    return durations.map((length) => {
      const step: Step = {
        bar: bar ?? '1',
        start,
        offset,
        beats,
        unit,
        length,
        midi: null,
        name: '休止',
        tieIn: false,
        tieOut: false,
        slur: '',
      }
      start += length
      offset += length
      return step
    })
  })
}

describe('跟谱节拍', () => {
  it('2/4、3/4、4/4 和 6/8 随谱切换，重复的小节号也能分开', () => {
    const steps = measures([2, 1, [2]], [3, 1, [3]], [4, 1, [1, 3]], [6, 0.5, [3]], [6, 0.5, [3]])
    const m = scoreMeter(steps, 0, steps.length - 1)
    expect(m).toMatchObject({ start: 0, length: 15, bars: 5 })
    const ticks = m.ticks(0, 15, 1)
    expect(ticks.map((t) => t.time)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 9.5, 10, 10.5, 11, 11.5, 12, 12.5, 13, 13.5, 14, 14.5,
    ])
    expect(ticks.filter((t) => t.accent === 'strong').map((t) => t.time)).toEqual([0, 2, 5, 9, 12])
    expect(ticks.filter((t) => t.accent === 'medium').map((t) => t.time)).toEqual([7, 10.5, 13.5])
    for (const { time, sub, ...beat } of ticks) {
      expect(sub).toBe(0)
      expect(m.at(time, 0)).toEqual(beat)
      expect(m.at(time, 3)).toEqual({ ...beat, bar: beat.bar + 15 })
    }
    expect(m.at(15)).toMatchObject({ bar: 4, beat: 6 })
  })

  it('从半拍开始的选段延续原始强弱，不在起点或终点多打拍', () => {
    const steps = measures([4, 1, [1.5, 0.5, 2]], [4, 1, [2, 2]])
    const m = scoreMeter(steps, 1, 3)
    expect(m).toMatchObject({ start: 1.5, length: 4.5, bars: 2 })
    expect(m.at(0)).toMatchObject({ beat: 2, bar: 0, accent: 'weak' })
    expect(m.at(m.length)).toMatchObject({ beat: 2, bar: 1 })
    expect(m.ticks(0, 5, 1).map((t) => [t.time, t.accent])).toEqual([
      [0.5, 'medium'],
      [1.5, 'weak'],
      [2.5, 'strong'],
      [3.5, 'weak'],
    ])
    expect(m.ticks(-3, 0.5, 2)).toEqual([
      { time: 0, bar: 0, beat: 2, unit: 1, beats: 4, accent: 'weak', sub: 1 },
    ])
    expect(m.ticks(0.5, 0.75, 4)).toEqual([
      { time: 0.5, bar: 0, beat: 3, unit: 1, beats: 4, accent: 'medium', sub: 0 },
    ])
    expect(m.ticks(1.5, 1.5, 3)).toEqual([])
    expect(m.ticks(2, 1, 1)).toEqual([])
    expect(m.ticks(4.5, 6, 1)).toEqual([])
  })

  it('按原曲判断弱起，选段截短、单小节练习和短末小节不误判', () => {
    const steps = measures([4, 1, [0.5, 0.5], '0'], [4, 1, [1, 3]], [4, 1, [2]])
    const m = scoreMeter(steps, 0, 4)
    expect(m.at(0)).toMatchObject({ beat: 4, accent: 'weak', bar: 0 })
    expect(m.at(1)).toMatchObject({ beat: 1, accent: 'strong', bar: 1 })
    expect(m.at(5)).toMatchObject({ beat: 1, accent: 'strong', bar: 2 })
    expect(m.ticks(0, 2, 1).map((t) => [t.time, t.beat])).toEqual([
      [0, 4],
      [1, 1],
    ])
    const partial = scoreMeter(steps, 1, 1)
    expect(partial.ticks(0, 0.5, 1)).toEqual([])
    expect(partial.ticks(0, 0.5, 2)[0]).toMatchObject({ time: 0, sub: 1, beat: 4, accent: 'weak' })
    const startOfFull = scoreMeter(steps, 2, 2)
    expect(startOfFull.at(0).beat).toBe(1)
    expect(scoreMeter(measures([4, 1, [1]]), 0, 0).at(0).beat).toBe(1)
    expect(scoreMeter(measures([4, 1, [1], '0']), 0, 0).at(0).beat).toBe(4)
  })

  it('静默挑战的两响两静跨选段循环连续计数', () => {
    const m = scoreMeter(measures([4, 1, [4]], [4, 1, [4]], [4, 1, [4]]), 0, 2)
    const sound = Array.from({ length: 12 }, (_, n) => m.at((n % 3) * 4, Math.floor(n / 3)).bar % 4 < 2)
    expect(sound).toEqual([
      true,
      true,
      false,
      false,
      true,
      true,
      false,
      false,
      true,
      true,
      false,
      false,
    ])
  })

  it('预备拍使用当前拍号，始终完整一小节，不受选段长度影响', () => {
    const m = scoreMeter(measures([3, 1, [2, 1]], [6, 0.5, [0.5, 2.5]]), 1, 2)
    expect(m.countLength(0)).toBe(3)
    expect(m.countTicks(0, 1).map((t) => t.beat)).toEqual([1, 2, 3])
    expect(m.countLength(1)).toBe(3)
    expect(m.countTicks(1, 2).map((t) => t.time)).toEqual(Array.from({ length: 12 }, (_, i) => i / 4))
    expect(m.countAt(1, -0.1)).toMatchObject({ beat: 1, unit: 0.5, beats: 6, accent: 'strong' })
    expect(m.countAt(1, 1.5)).toMatchObject({ beat: 4, accent: 'medium' })
    expect(m.countAt(1, 3).beat).toBe(6)
  })

  it('半拍弱起或中途点选都在最后一拍的后半拍进入，保留原谱正拍', () => {
    const steps = measures([4, 1, [0.5], '0'], [4, 1, [0.5, 3.5], '1'])
    const full = scoreMeter(steps, 0, 2)
    expect(full.countLength(0)).toBe(3.5)
    expect(full.countLength(0, 2)).toBe(1.5)
    expect(full.countLength(0.5)).toBe(4)
    expect(full.countLength(1)).toBe(3.5)
    expect(full.countTicks(0, 2).map((t) => t.time)).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3])
    expect(full.ticks(0, 1, 1).map((t) => t.time)).toEqual([0.5])
    expect(full.at(0.5 - 1e-14)).toMatchObject({ bar: 1, beat: 1 })
    expect(full.at(0.5 - 0.001)).toMatchObject({ bar: 0, beat: 4 })
    const selection = scoreMeter(steps, 2, 2)
    expect(selection.countLength(0)).toBe(3.5)
    expect(selection.at(0)).toMatchObject({ beat: 1, accent: 'strong' })
  })

  it('6/8 与三连音起点按本拍单位计算，整拍附近的浮点误差不减一拍', () => {
    const m = scoreMeter(measures([6, 0.5, [3]]), 0, 0)
    expect(m.countLength(0.25)).toBe(2.75)
    expect(m.countLength(0.25, 2)).toBe(0.75)
    expect(m.countLength(1 / 6, 2)).toBeCloseTo(2 / 3)
    expect(m.countLength(1 - 1e-14)).toBe(3)
    expect(m.countLength(1 + 1e-14)).toBe(3)
  })

  it('相邻窗口与整段调度完全一致，连音和浮点误差不会额外触发拍点', () => {
    const steps = measures([4, 1, Array(12).fill(1 / 3)], [4, 1, [4]], [6, 0.5, [3]])
    const m = scoreMeter(steps, 1, steps.length - 1)
    for (const d of [1, 2, 3, 4] as const) {
      const all = m.ticks(0, m.length, d)
      const windows = [0, 1 / 3, 2 / 3, 2, 3, 3.5, 11 / 3, 4, 5.387, 6, 7, 23 / 3, 8, 10, m.length]
      const parts = windows.slice(1).flatMap((t, i) => m.ticks(windows[i], t, d))
      expect(parts).toEqual(all)
      expect(all.every((t, i) => !i || t.time > all[i - 1].time)).toBe(true)
      expect(all.every((t) => !t.sub || t.accent === 'weak')).toBe(true)
      expect(all.filter((t) => !t.sub)).toHaveLength(13)
      expect(all.filter((t) => t.accent === 'strong')).toHaveLength(2)
    }
    expect(m.ticks(0, 1 / 3, 3)[0]).toMatchObject({ time: 0, beat: 1, sub: 1 })
  })

  it('长谱按窗口读取，空选段、异常拍号或时间不引发无界循环', () => {
    const long = Array.from({ length: 5000 }, (_, i) => ({
      ...measures([64, 1 / 16, [4]])[0],
      start: i * 4,
    }))
    const m = scoreMeter(long, 0, 4999)
    expect(m.ticks(19999, 20000, 4)).toHaveLength(64)
    expect(m.at(m.length)).toMatchObject({ bar: 4999, beat: 64 })
    expect(m.ticks(NaN, Infinity, 2)).toEqual([])
    const empty = scoreMeter([], 0, 0)
    expect(empty).toMatchObject({ length: 0, bars: 0, start: 0 })
    expect(empty.ticks(0, 10, 1)).toEqual([])
    expect(empty.countTicks(0, 4)).toEqual([])
    expect(empty.at(0)).toMatchObject({ beat: 1, unit: 1, beats: 4 })
    const invalid = scoreMeter(measures([Infinity, 1e-15, [1]]), 0, 0)
    expect(invalid.at(0)).toMatchObject({ unit: 1, beats: 4 })
    expect(invalid.ticks(0, 1, 2)).toHaveLength(2)
  })
})
