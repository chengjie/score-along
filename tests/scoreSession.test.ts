import { expect, test } from 'vitest'
import type { Sheet } from '../src/learning/scoreFiles'
import { barAt, readCheckpoint } from '../src/learning/scoreSession'
import { makeSteps } from '../src/learning/phrasing'

const steps = makeSteps(
  [
    [60, 1],
    [60, 1],
    [60, 1],
    [60, 1],
    [60, 1],
  ],
  2,
)
const sheets = [{ id: 'first', steps }] as Sheet[]
const legacy = { id: 'first', left: 1, right: 3, bpm: 64, loop: false }

test('score resume preserves loop off and validates its cursor against the stored range', () => {
  const restore = (change: Record<string, unknown> = {}) =>
    readCheckpoint(JSON.stringify({ ...legacy, ...change }), sheets)?.mark
  expect(restore()).toEqual({ ...legacy, position: 1 })
  expect(restore({ repeatCount: 3, restSeconds: 5 })).toEqual({
    ...legacy,
    position: 1,
    repeatCount: 3,
    restSeconds: 5,
  })
  expect(restore({ repeatCount: -3, restSeconds: 2 })).toEqual({
    ...legacy,
    position: 1,
    repeatCount: 0,
    restSeconds: 2,
  })
  expect(restore({ position: 3 })).toEqual({ ...legacy, position: 3 })
  expect(restore({ position: 4 })?.position).toBe(1)
  for (const bad of [
    { left: 4 },
    { left: -1 },
    { right: 5 },
    { bpm: '80' },
    { loop: 1 },
    { id: 'removed' },
  ])
    expect(restore(bad)).toBeUndefined()
  expect(readCheckpoint('{invalid', sheets)).toBeUndefined()
})
test('adjacent bar practice works for pickups, repeated labels, and a short last measure', () => {
  const bars = steps
    .slice(1)
    .map((s, i) => ({ ...s, bar: i ? '1' : '0', offset: i === 0 ? 0 : s.offset }))
  expect(barAt(bars, 0, -1)).toBeUndefined()
  expect(barAt(bars, 0, 1)).toEqual({ left: 1, right: 2 })
  expect(barAt(bars, 2, 0)).toEqual({ left: 1, right: 2 })
  expect(barAt(bars, 1, -1)).toEqual({ left: 0, right: 0 })
  expect(barAt(bars, 2, 1)).toEqual({ left: 3, right: 3 })
  expect(barAt(bars, 3, 1)).toBeUndefined()
})
