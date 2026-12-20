import { test, expect } from 'vitest'
import { positions, compareKeys } from '../src/learning/instruments'
test('held sound cannot stand in for a pressed key', () => {
  expect(compareKeys([60, 64], [60, 65], [64])).toEqual({
    missing: [64],
    extra: [65],
    sustained: [64],
    passed: false,
  })
  expect(compareKeys([60, 64], [64, 60], []).passed).toBe(true)
  expect(compareKeys([60], [60], [62]).passed).toBe(false)
})
test('fretboard follows tuning with all equivalent positions', () => {
  expect(positions('standard').filter((p) => p.midi === 64)).toHaveLength(3)
  expect(positions('dropD')[0].midi).toBe(38)
  expect(positions('openG')).toHaveLength(78)
})
