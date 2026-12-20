import { it, expect } from 'vitest'
import {
  meters,
  patterns,
  sequence,
  rhythmReport,
  rhythmAdvice,
  rhythmGrid,
  rhythmInputWindow,
  rhythmReview,
  rhythmSummary,
  rhythmName,
  rhythmSequence,
  validRhythmTake,
  type RhythmTake,
  type RhythmSettings,
} from '../src/learning/rhythm'
import { encode, decode } from '../src/learning/archive'
import type { Activity } from '../src/learning/studio'
import { timeline } from '../src/learning/path'
it('groups compound time and restores clicks after silence', () => {
  for (const m of meters)
    for (const type of Object.keys(patterns)) {
      const { pulses, beats } = sequence(m, 120, 3, type, 2, 1, [0], true)
      expect(beats).toBe(+m.split('/')[0] / (m.endsWith('8') ? 3 : 1))
      expect(pulses.every((p) => p.silent === (p.bar === 2))).toBe(true)
      const taps = pulses.filter((p) => p.hit).map((p) => p.time - 20)
      expect(rhythmReport(pulses, taps)).toMatchObject({ score: 100, mean: -20, spread: 0 })
      expect(rhythmReport(pulses, [...taps, taps[1]]).extra).toBe(1)
    }
})

const settings: RhythmSettings = {
  meter: '6/8',
  pattern: '三连音',
  bpm: 120,
  bars: 2,
  ramp: 4,
  gap: 1,
  pickup: true,
  accent: [0, 1],
  source: '麦克风',
  strength: 0.17,
  latencyMs: 42,
}
const { pulses } = rhythmSequence(settings)
const targets = pulses.filter((p) => p.hit)
const taps = targets.map((p, i) => p.time + (i % 2 ? 22 : -19))
taps.splice(2, 1)
taps.push(targets.at(-1)!.time + 96)
const result = rhythmReport(pulses, taps)
const take: RhythmTake = { version: 1, settings, offsets: result.offsets, extraMs: result.extraMs }
const record: Activity = {
  kind: 'activity',
  id: 'rhythm-example',
  instrument: 'theory',
  target: 'rhythm',
  score: result.score,
  time: 12,
  duration: 3200,
  detail: rhythmSummary(result),
  name: rhythmName(settings),
  rhythm: take,
}
const archive = (...items: Activity[]) =>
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
    items,
    banks: [],
  })

it('keeps the original offsets, unmatched taps and silent accents after a backup round trip', async () => {
  expect(result.miss).toBe(1)
  expect(result.extra).toBe(1)
  expect(result.offsets.slice(0, 3)).toEqual([-19, 22, null])
  expect(result.extraMs).toEqual([Math.round(taps.at(-1)!)])
  expect(result.silentHits).toBe(6)
  const restored = await decode(archive(record))
  const copy = timeline(
    [],
    restored.items.filter((r) => r.kind === 'activity'),
  )[0].action.activity!
  expect(copy).toEqual(record)
  expect(rhythmReview(copy.rhythm!)).toMatchObject({
    ...result,
    extras: [expect.stringContaining('2 小节 · 2 拍')],
  })
})

it('keeps older summary-only rows readable without inventing missing detail', async () => {
  const legacy = { ...record, id: 'summary', rhythm: undefined, detail: '漏拍 1' }
  const restored = await decode(archive(legacy, record))
  expect(restored.items).toHaveLength(2)
  expect(restored.items[0]).not.toHaveProperty('rhythm')
})

it('matches the closest tap and reports the duplicate near the weak pickup', () => {
  const first = targets[0].time
  const r = rhythmReport(pulses, [first - 39, first + 4])
  expect(r.offsets[0]).toBe(4)
  expect(r.extraMs).toEqual([first - 39])
  expect(rhythmReview({ ...take, offsets: r.offsets, extraMs: r.extraMs }).extras[0]).toContain('预备')
  expect(rhythmSummary(rhythmReport(pulses, [first + 200]))).toContain('未命中')
})

it('accepts a valid MIDI source and rejects mismatched scores or corrupt settings and arrays', async () => {
  const port = { id: 14, name: 'Test port' }
  const midi = { ...take, settings: { ...settings, source: 'MIDI' as const, latencyMs: 0, port } }
  expect(validRhythmTake(midi, record.name, result.score)).toBe(true)
  for (const bad of [
    { ...record, target: 'journal' },
    { ...record, score: 0 },
    { ...record, name: '2/4 基本拍 90 BPM' },
    ...[
      null,
      { ...take, version: 2 },
      { ...take, offsets: [] },
      { ...take, offsets: [200, ...take.offsets.slice(1)] },
      { ...take, extraMs: [-1] },
      { ...take, extraMs: [99999] },
      ...[
        { bars: 0 },
        { meter: '1/1' },
        { pattern: 'constructor' },
        { ramp: 5 },
        { gap: 3 },
        { source: 'MIDI' },
        { port },
        { accent: [2] },
        { accent: [0, 0] },
        { pickup: 1 },
        { strength: 1.01 },
        { latencyMs: -1 },
      ].map((change) => ({ ...take, settings: { ...settings, ...change } })),
    ].map((rhythm) => ({ ...record, rhythm })),
  ])
    await expect(decode(archive(bad as Activity))).rejects.toThrow()
})

it('supports the longest exercise and a missing final beat without dropping silent bars', () => {
  const longest = { ...settings, meter: '4/4', pattern: '四等分', bpm: 240, bars: 64, gap: 8 }
  const { pulses } = rhythmSequence(longest)
  const r = rhythmReport(pulses, [pulses.find((p) => p.hit)!.time])
  expect(r.miss).toBe(1024)
  expect(
    validRhythmTake(
      { ...take, settings: longest, offsets: r.offsets, extraMs: r.extraMs },
      rhythmName(longest),
      r.score,
    ),
  ).toBe(true)
})

it.each([
  ['基本拍', 1, [1]],
  ['二等分', 2, [1, 2]],
  ['三连音', 3, [1, 2, 3]],
  ['四等分', 4, [1, 2, 3, 4]],
  ['附点', 4, [1, 4]],
  ['切分', 4, [1, 2, 4]],
  ['后半拍', 2, [2]],
] as const)(
  'uses the physical slot of each %s stroke in training and archived results',
  (pattern, n, slots) => {
    const s = { ...settings, pattern }
    const seq = rhythmSequence(s)
    const beat = seq.pulses.filter((p) => p.bar === 1 && p.beat === 0)
    expect(beat).toHaveLength(n)
    expect(beat.filter((p) => p.hit).map((p) => p.slot)).toEqual(slots)
    if (n > 1) expect(rhythmGrid(pattern).guide).toContain(slots.join('、'))
    // Simulate a 5.1.3 take: one timing value per actual stroke, not per grid slot.
    const expected = seq.pulses.filter((p) => p.hit)
    const previous: RhythmTake = {
      version: 1,
      settings: s,
      offsets: Array(1 + 4 * slots.length).fill(0),
      extraMs: [],
    }
    expect(validRhythmTake(previous, rhythmName(s), 100)).toBe(true)
    const decoded = rhythmReview(previous)
    expect(decoded.expected.slice(1, slots.length + 1).map((p) => p.slot)).toEqual(slots)
    expect(decoded.expected.map((p) => p.time)).toEqual(expected.map((p) => p.time))
    expect(decoded.silentHits).toBe(2 * slots.length)
  },
)

it.each([
  ['附点', 120, 150],
  ['三连音', 160, 180],
  ['四等分', 240, 140],
  ['基本拍', 240, 500],
] as const)(
  'captures the last %s stroke at %i BPM with %i ms of input latency',
  (pattern, bpm, latencyMs) => {
    const s = { ...settings, meter: '4/4', bars: 1, gap: 0, pickup: false, pattern, bpm, latencyMs }
    const seq = rhythmSequence(s)
    const capture = rhythmInputWindow(seq, latencyMs)
    const targets = seq.pulses.filter((p) => p.hit)
    const arrivals = targets.map((p) => p.time + latencyMs)
    expect(arrivals.at(-1)).toBeGreaterThan(seq.time)
    expect(capture.endAt).toBeGreaterThan(arrivals.at(-1)!)
    const taps = arrivals.map(capture.tapAt).filter((t): t is number => t !== null)
    expect(rhythmReport(seq.pulses, taps)).toMatchObject({ score: 100, miss: 0, extra: 0 })
    expect(capture.tapAt(arrivals[0] - 161)).toBeNull()
    expect(capture.tapAt(capture.endAt)).toBeNull()
    expect(rhythmInputWindow(seq, 0).endAt).toBe(seq.time)
  },
)

it('keeps hit scores comparable and flags unstable timing even with zero mean offset', () => {
  const { pulses } = sequence('4/4', 90, 1, '基本拍', 0, 0, [0], false)
  const targets = pulses.filter((p) => p.hit)
  const report = (early: number, late = early) =>
    rhythmReport(
      pulses,
      targets.map((p, i) => p.time + (i % 2 ? late : early)),
    )
  const r = report(-149, 149)
  expect(r).toMatchObject({ score: 100, mean: 0, spread: 149 })
  expect(rhythmAdvice(r)).toContain('抵消')
  expect(rhythmAdvice(report(-45))).toContain('偏早')
  expect(rhythmAdvice(report(45))).toContain('偏晚')
  expect(rhythmAdvice(rhythmReport(pulses, []))).toContain('预备小节')
})
