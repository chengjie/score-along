import { describe, it, expect } from 'vitest'
import type { Step } from '../src/learning/score'
import { reference } from '../src/music'
import { Follower, compare, targets, type PerformanceRow } from '../src/learning/follow'
import { WaitCoach, sameScoringContext } from '../src/learning/coach'
import {
  registers,
  validVocalSettings,
  vocalLabel,
  vocalShift,
  type VocalSettings,
} from '../src/learning/vocalShift'
import { edition, catalog } from '../src/learning/repertoire'
import { profiles, timeline } from '../src/learning/path'
import { resultKey, trends, mastery } from '../src/learning/growth'
import type { VocalEntry } from '../src/learning/vocalSession'
import { encode, decode } from '../src/learning/archive'

const tone: Step = {
  bar: '1',
  start: 0,
  length: 1,
  offset: 0,
  midi: 69,
  name: 'A4',
  unit: 1,
  beats: 4,
  slur: '',
  tieIn: false,
  tieOut: false,
}
const lower = { register: 'lower' } as const
const higher = { register: 'higher' } as const
const free = { register: 'free' } as const
const hit = (midi: number, begin = 0, ms = 1000) => ({ begin, end: begin + ms, ms, midi })
const score = (actual: number, vocal?: VocalSettings) =>
  compare([tone], 0, 0, 60, 25, [hit(actual)], vocal).notes[0]
describe('演唱八度与移调', () => {
  it('音区与移调组合，超出整半音范围的设置不从备份导入', () => {
    expect(vocalShift('lower', 2)).toBe(-10)
    expect(vocalShift('higher', -3)).toBe(9)
    expect(vocalShift('free', -12)).toBe(-12)
    expect(vocalShift('original', 0)).toBe(0)
    expect(vocalLabel({ register: 'lower', transpose: 2 })).toContain('+2')
    expect(validVocalSettings({ instrument: 'voice' })).toBe(true)
    for (const register of Object.keys(registers))
      expect(validVocalSettings({ instrument: 'voice', register, transpose: -12 })).toBe(true)
    for (const transpose of [13, -13, 0.5, '3', NaN, null])
      expect(validVocalSettings({ instrument: 'voice', transpose })).toBe(false)
    expect(validVocalSettings({ instrument: 'voice', register: 'toString' })).toBe(false)
    expect(validVocalSettings({ instrument: 'piano', register: 'free' })).toBe(false)
  })
  it('固定低八度时仍保留失准与跨八度错误，自由八度仅豁免整八度', () => {
    expect(score(57).issues).toEqual(['错音'])
    expect(score(57, lower).score).toBe(100)
    expect(score(57.35, lower)).toMatchObject({ cents: 35, issues: ['偏高'] })
    expect(score(69, lower)).toMatchObject({ cents: 1200, issues: ['错音'] })
    expect(score(81, higher).score).toBe(100)
    expect(score(59, { ...lower, transpose: 2 }).score).toBe(100)
    expect(score(45, free).score).toBe(100)
    expect(score(45.4, free)).toMatchObject({ cents: 40, issues: ['偏高'] })
    expect(score(58, { ...free, transpose: 1 }).score).toBe(100)
    expect(score(58, free).issues).toEqual(['错音'])
    expect(tone.midi).toBe(69)
  })
  it('延音与休止保持原时序，跨八度误唱不会被固定音区隐藏', () => {
    const steps = [
      { ...tone, tieOut: true },
      { ...tone, tieIn: true, start: 1, offset: 1 },
      { ...tone, midi: null, start: 2, offset: 2 },
      { ...tone, start: 3, offset: 3 },
    ]
    expect(targets(steps, 0, 3, 60, lower)).toEqual([
      { index: 0, last: 1, midi: 57, begin: 0, end: 2000 },
      { index: 3, last: 3, midi: 57, begin: 3000, end: 4000 },
    ])
    const hits = [hit(57, 0, 2000), hit(69, 3000)]
    expect(compare(steps, 0, 3, 60, 25, hits, lower).notes.map((n) => n.issues)).toEqual([
      [],
      [],
      [],
      ['错音'],
    ])
    expect(compare(steps, 0, 3, 60, 25, hits, free).score).toBe(100)
    expect(hits.map((n) => n.midi)).toEqual([57, 69])
  })
  it('跟谱实时位置按相同规则比对，保留实唱 MIDI 与非标准 A4', () => {
    for (const [vocal, actual, match] of [
      [lower, 57, true],
      [higher, 81, true],
      [free, 45, true],
      [{ ...lower, transpose: 2 }, 59, true],
      [lower, 69, false],
      [free, 58, false],
    ] as const) {
      const f = new Follower([tone], 0, 0, 60, 442, vocal)
      for (let t = 0; t < 300; t += 20) f.push(t, reference(actual, 442))
      expect(f.position).toBe(match ? 0 : null)
      expect(f.sounds[0].midi).toBeCloseTo(actual)
    }
  })
  it('等音慢练只认目标移调，八度等价的后一个音不能用同一个长音跨过', () => {
    const fixed = new WaitCoach([tone], 0, 0, 25, { ...lower, transpose: -1 })
    for (let t = 0; t < 200; t += 20) fixed.push(t, 68)
    expect(fixed.at).toBe(0)
    for (let t = 200; t < 400; t += 20) fixed.push(t, 56)
    expect(fixed.at).toBe(1)
    const wait = new WaitCoach([tone, { ...tone, start: 1, midi: 81 }], 0, 1, 25, free)
    for (let t = 0; t < 1000; t += 20) wait.push(t, 57)
    expect(wait.at).toBe(1)
    for (let t = 1000; t < 1200; t += 20) wait.push(t, 69)
    expect(wait.at).toBe(2)
  })
})
const sheet = edition(catalog[0])
const example: PerformanceRow = {
  kind: 'performance',
  id: 'initial',
  time: 1,
  duration: 1200,
  mode: '智能提速',
  name: sheet.name,
  sheet: sheet.id,
  instrument: 'voice',
  bpm: 60,
  left: 0,
  right: sheet.steps.length - 1,
  a4: 440,
  tolerance: 25,
  score: 95,
  bars: [],
  notes: [],
}
describe('人声练习历史分组', () => {
  it('备份保留旧记录及低八度记录，拒绝非法音区和乐器移调', async () => {
    const archive = (row: PerformanceRow) =>
      encode({
        core: {
          version: 1,
          attempts: [],
          preferences: {
            a4: 440,
            topD: false,
            tolerance: 25,
            low: 48,
            high: 72,
            minutes: 5,
            tone: 'auto',
            dynamics: 'normal',
          },
        },
        local: {},
        items: [example, { ...row, id: 'modern' }],
        banks: [],
      })
    const sample = { ...example, ...lower, transpose: -2 }
    const restored = await decode(archive(sample))
    expect(restored.items[0]).toEqual(example)
    expect(restored.items[1]).toMatchObject({ register: 'lower', transpose: -2 })
    await expect(decode(archive({ ...sample, transpose: 13 }))).rejects.toThrow()
    await expect(decode(archive({ ...sample, instrument: 'harmonica' }))).rejects.toThrow()
  })
  it('旧人声成绩与原谱兼容，不会混入其他音区或移调的智能提速', () => {
    expect(sameScoringContext(example, { ...example, register: 'original', transpose: 0 })).toBe(true)
    for (const settings of [lower, higher, free, { transpose: -1 }] as const) {
      const other = { ...example, ...settings }
      expect(sameScoringContext(example, other)).toBe(false)
    }
    expect(
      sameScoringContext(
        { ...example, instrument: 'piano' },
        { ...example, instrument: 'piano', ...free },
      ),
    ).toBe(true)
  })
  it('复练计划沿用上次的人声目标，跨日掌握、档案和成长统计不会跨音区', () => {
    const actual = { ...example, ...lower, id: 'recent', time: 86400001, transpose: -1 }
    const events = timeline([], [example, actual])
    expect(events[0].name).toContain('低八度')
    expect(profiles(events).find((p) => p.id === 'voice')?.skills).toHaveLength(2)
    expect(trends(events, actual.time)).toHaveLength(2)
    expect(mastery(sheet, [example, actual], 'voice', 60, actual.time).days).toBe(1)
  })
  it('同名演唱按曲谱、速度、调式、提示层与分句独立复盘', () => {
    const entry: VocalEntry = {
      kind: 'activity',
      target: 'vocal',
      name: '练习',
      time: 1,
      duration: 1000,
      detail: '',
      id: 'v',
      instrument: 'voice',
      score: 80,
      vocal: {
        sheet: 's',
        bpm: 80,
        a4: 440,
        register: 'lower',
        transpose: 0,
        guide: 'lane',
        layout: 'default',
        start: 0,
        end: 2,
        mode: 'phrase',
        lines: [],
        trace: [],
      },
    }
    const current = resultKey(timeline([], [entry])[0])
    for (const change of [
      { sheet: 's2' },
      { bpm: 81 },
      { a4: 442 },
      { register: 'original' },
      { transpose: -1 },
      { guide: 'staff' },
      { layout: 'other' },
      { start: 0.1 },
      { end: 2.1 },
      { mode: 'echo' },
    ] as const) {
      const other = { ...entry, id: 'v2', vocal: { ...entry.vocal, ...change } }
      const recent = timeline([], [other, entry])
      expect(resultKey(recent[0])).not.toBe(current)
      expect(profiles(recent).find((p) => p.id === 'voice')?.skills).toHaveLength(2)
    }
  })
})
