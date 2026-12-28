import { describe, expect, it } from 'vitest'
import { compare, type Sound } from '../src/learning/follow'
import { makeSteps } from '../src/learning/phrasing'
import type { PracticeReview } from '../src/learning/practiceReview'
import { compareReviews, mismatch, reliable, weakSpots } from '../src/learning/reviewAnalysis'
import type { Step } from '../src/learning/score'

// Identical calibration targets; all test observations come from the live matcher.
const day = (offset: number, hour = 12) => new Date(2026, 2, 15 + offset, hour).getTime()
const now = day(0)
const steps = makeSteps(Array.from({ length: 4 }, () => [69, 1]))
const hit = (i: number, cents = 0, delay = 0, ms = 1000): Sound => {
  const begin = i * 1000 + delay
  return { begin, end: begin + ms, midi: 69 + cents / 100, ms }
}
const clean = [hit(0), hit(1), hit(2), hit(3)]
const late = [hit(0), hit(1, 0, 170), hit(2), hit(3)]
function take(time: number, sounds = late, scoreSteps: Step[] = steps, left = 0): PracticeReview {
  const right = scoreSteps.length - 1
  const { score, notes } = compare(scoreSteps, left, right, 60, 25, sounds)
  return {
    id: 'take-' + time,
    time,
    kind: 'practiceReview',
    sheet: 'example',
    version: 'a'.repeat(64),
    instrument: 'harmonica',
    mode: '标准跟谱',
    topD: false,
    left,
    right,
    bpm: 60,
    a4: 440,
    tolerance: 25,
    score,
    notes,
  }
}

describe('跨次练习对比', () => {
  it('requires the exact target and grading conditions, with instrument-specific options', () => {
    const a = take(day(-1))
    const b = take(now)
    const changes: Partial<PracticeReview>[] = [
      { sheet: 'copy' },
      { version: 'b'.repeat(64) },
      { instrument: 'piano' },
      { mode: '智能提速' },
      { left: 1 },
      { right: 2 },
      { bpm: 61 },
      { a4: 442 },
      { tolerance: 15 },
      { topD: true },
      { harmonicaShift: 12 },
    ]
    for (const change of changes) {
      expect(mismatch(a, { ...b, ...change })).toBeTruthy()
      expect(compareReviews(steps, a, { ...b, ...change })).toBeUndefined()
    }
    const voice = { ...a, instrument: 'voice' } as const
    expect(mismatch(a, { ...b, harmonicaShift: 0 })).toBe('')
    expect(mismatch(a, { ...b, harmonicaShift: 12 })).toBe('口琴演奏音区不同')
    const shifted = { ...a, harmonicaShift: 2 }
    expect(mismatch(shifted, { ...b, harmonicaShift: 12 })).toBe('口琴移调不同')
    expect(compareReviews(steps, shifted, { ...b, harmonicaShift: 3 })).toBeUndefined()
    expect(compareReviews(steps, shifted, { ...b, harmonicaShift: 2 })?.changes).toEqual([])
    expect(mismatch(voice, { ...voice, transpose: 0, register: 'original', topD: true })).toBe('')
    expect(mismatch(voice, { ...voice, transpose: 2 })).toBeTruthy()
    expect(mismatch(voice, { ...voice, register: 'free' })).toBeTruthy()
    expect(compareReviews(steps, a, a)).toBeUndefined()
    expect(compareReviews(steps, a, b)?.changes).toEqual([])
  })

  it('rejects incomplete, sparsely matched, globally shifted, and out-of-range results', () => {
    const a = take(day(-1))
    const sparse = take(now)
    delete sparse.notes[2]
    for (const bad of [
      sparse,
      take(now, [hit(0)]),
      take(
        now,
        clean.map((_, i) => hit(i, 0, 180)),
      ),
      { ...take(now), notes: a.notes.slice(0, -1) },
      { ...take(now), notes: [a.notes[0], ...a.notes.slice(2)] },
    ]) {
      expect(reliable(steps, bad)).toBe(false)
      expect(compareReviews(steps, a, bad)).toBeUndefined()
    }
    const high = makeSteps([[98, 1]])
    const last = take(now, [hit(0, 2900)], high)
    expect(reliable(high, last)).toBe(false)
    expect(reliable(high, { ...last, topD: true })).toBe(true)
    const shifted = makeSteps([[86, 1]])
    expect(reliable(shifted, { ...last, harmonicaShift: 12 })).toBe(false)
    expect(reliable(shifted, { ...last, harmonicaShift: 12, topD: true })).toBe(true)
    const translated = makeSteps([[96, 1]])
    expect(reliable(translated, { ...last, harmonicaShift: 2 })).toBe(false)
    expect(reliable(translated, { ...last, harmonicaShift: 2, topD: true })).toBe(true)
    expect(reliable([], a)).toBe(false)
    const rest = makeSteps([
      [69, 1],
      [null, 1],
      [69, 1],
      [69, 1],
    ])
    const silent = take(now, [hit(0), hit(2), hit(3)], rest)
    expect(reliable(steps, silent)).toBe(false)
    expect(reliable(rest, a)).toBe(false)
  })

  it('can check a take and compare it without rendering bar positions or pitch labels', () => {
    const a = take(day(-1))
    const b = take(now, clean)
    const raw = steps.map((s) => ({
      ...s,
      get name(): string {
        throw Error('unnecessary pitch label')
      },
      get bar(): string {
        throw Error('unnecessary bar layout')
      },
    }))
    expect(reliable(raw, a)).toBe(true)
    expect(compareReviews(raw, a, b)).toEqual(compareReviews(steps, a, b))
    const rows = [a, b, take(day(-2)), take(day(-3))]
    expect(weakSpots(raw, rows, now)).toEqual(weakSpots(steps, rows, now))
  })

  it('compares absolute positions on a partial segment and includes gains and new errors', () => {
    const a = take(day(-1), [hit(0, 0, 175), hit(1), hit(2)], steps, 1)
    const b = take(now, [hit(0), hit(1, -32), hit(2)], steps, 1)
    expect(compareReviews(steps, a, b)).toEqual({
      before: { total: 3, pitch: 3, timing: 2, duration: 3, missed: 0, extra: 0 },
      after: { total: 3, pitch: 2, timing: 3, duration: 3, missed: 0, extra: 0 },
      delta: b.score - a.score,
      changes: [
        { index: 1, before: ['拖拍'], after: [] },
        { index: 2, before: [], after: ['偏低'] },
      ],
    })
  })

  it('counts a tie once but leaves extras on the written continuation and on rests', () => {
    const tied = makeSteps([
      [69, 1],
      [69, 1],
      [null, 1],
      [69, 1],
    ])
    tied[0].tieOut = tied[1].tieIn = true
    const a = take(day(-1), [hit(0, 35, 0, 2000), hit(1), hit(2), hit(2.2), hit(3)], tied)
    const b = take(now, [hit(0, 0, 0, 2000), hit(2), hit(3)], tied)
    const comparison = compareReviews(tied, a, b)
    expect(comparison?.before).toMatchObject({ total: 2, pitch: 1, extra: 3 })
    expect(comparison?.after).toMatchObject({ total: 2, pitch: 2, extra: 1 })
    expect(comparison?.changes).toEqual([
      { index: 0, before: ['偏高'], after: [] },
      { index: 1, before: ['多奏'], after: [] },
      { index: 2, before: ['多奏', '多奏'], after: ['多奏'] },
    ])
    const rows = [0, -1, -2].map((d) => ({ ...a, id: 'id' + d, time: day(d) }))
    expect(weakSpots(tied, rows, now).spots.map((s) => [s.index, s.issue, s.hits])).toEqual([
      [0, '偏高', 3],
      [1, '多奏', 3],
      [2, '多奏', 3],
    ])
  })
})

describe('长期弱点', () => {
  it('needs three independent takes of the same issue at the same position over two local dates', () => {
    expect(weakSpots(steps, [], now)).toEqual({ total: 0, days: 0, spots: [] })
    const today = [9, 10, 11].map((hour) => take(day(0, hour)))
    expect(weakSpots(steps, today, now)).toEqual({ total: 3, days: 1, spots: [] })
    expect(weakSpots(steps, [...today, take(day(-1), clean)], now).spots).toEqual([])
    const otherPosition = take(day(-1), [hit(0), hit(1), hit(2, 0, 170), hit(3)])
    const early = take(day(-2), [hit(0), hit(1, 0, -170), hit(2), hit(3)])
    expect(weakSpots(steps, [...today.slice(0, 2), otherPosition, early], now).spots).toEqual([])
    const twoDays = [...today.slice(0, 2), take(day(-1, 23))]
    expect(weakSpots(steps, twoDays, now).spots).toMatchObject([
      { index: 1, issue: '拖拍', hits: 3, total: 3, days: 2, last: day(0, 10), resolved: false },
    ])
  })
  it('filters duplicates, future, mismatched, unreliable and stale attempts before limiting the window', () => {
    const base = take(now)
    const rows = [
      base,
      base,
      take(now + 1),
      take(day(-29, 0)),
      take(day(-29, 0) - 1),
      { ...take(day(-2)), bpm: 65 },
      take(day(-3), []),
      take(
        day(-4),
        clean.map((_, i) => hit(i, 0, 180)),
      ),
    ]
    expect(weakSpots(steps, rows, now)).toEqual({ total: 2, days: 2, spots: [] })
    const mixed = Array.from({ length: 14 }, (_, i) => take(day(i - 13), i > 9 ? late : clean))
    expect(weakSpots(steps, mixed, now)).toEqual({ total: 10, days: 10, spots: [] })
    expect(mixed[0].time).toBe(day(-13))
  })
  it('orders recurring problems before improvements and requires two successful retests', () => {
    const both = [hit(0), hit(1, 0, 170), hit(2, -35), hit(3)]
    const old = [-5, -4, -3].map((i) => take(day(i), both))
    const rows = [...old, take(day(-2), clean), take(day(-1)), take(now)]
    expect(weakSpots(steps, rows, now).spots).toMatchObject([
      { index: 1, issue: '拖拍', hits: 5, total: 6, resolved: false },
      { index: 2, issue: '偏低', hits: 3, total: 6, resolved: true },
    ])
    expect(weakSpots(steps, rows, now).spots[1].observations).toEqual(
      rows.map((r, i) => ({ time: r.time, hit: i < 3 })),
    )
    for (const last of [
      [hit(0), hit(1), hit(3)],
      [hit(0), hit(1), hit(2, 34), hit(3)],
    ]) {
      const result = weakSpots(steps, [...old, take(day(-1), clean), take(now, last)], now)
      expect(result.spots.find((s) => s.index === 2)?.resolved).toBe(false)
    }
  })
  it('does not promote a missed note or an opposite timing error to a recovery', () => {
    const early = [hit(0), hit(1, 0, -170), hit(2), hit(3)]
    const missed = [hit(0), hit(2), hit(3)]
    const repeatedlyLate = [-4, -3, -2].map((i) => take(day(i)))
    for (const last of [early, missed]) {
      expect(
        weakSpots(steps, [...repeatedlyLate, take(day(-1), clean), take(now, last)], now).spots,
      ).toMatchObject([{ issue: '拖拍', resolved: false }])
    }
    const extras = [hit(0), hit(1), hit(1.2), hit(1.4), hit(2), hit(3)]
    const repeatedExtras = [-4, -3, -2].map((i) => take(day(i), extras))
    expect(
      weakSpots(steps, [...repeatedExtras, take(day(-1), clean), take(now, missed)], now).spots,
    ).toMatchObject([{ issue: '多奏', hits: 3, resolved: false }])
  })
})
