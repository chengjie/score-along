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
test('MIDI input keeps low piano keys distinct from their higher octaves and pedal releases', () => {
  expect(compareKeys([21, 22, 108], [108, 21, 22], []).passed).toBe(true)
  expect(compareKeys([21, 108], [33, 108], [21])).toEqual({
    missing: [21],
    extra: [33],
    sustained: [21],
    passed: false,
  })
})
test('fretboard follows tuning with all equivalent positions', () => {
  expect(positions('standard').filter((p) => p.midi === 64)).toHaveLength(3)
  expect(positions('dropD')[0].midi).toBe(38)
  expect(positions('openG')).toHaveLength(78)
})
