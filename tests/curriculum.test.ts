import { test, expect } from 'vitest'
import { latest, levels, topics, study, voicing, wheel, relatives } from '../src/learning/curriculum'
test('every level includes four interactive self checks', () => {
  expect(levels.length).toBe(8)
  for (let level = 0; level < 8; level++) {
    const units = topics.filter((t) => t.level === level)
    expect(units.length).toBe(4)
    for (const u of units) {
      expect(new Set(u.options).size).toBe(3)
      expect(u.pattern.length).toBeGreaterThan(0)
      expect(study(u.id, u.answer, undefined, 100, 5).passed).toBe(true)
    }
  }
})
test('early repeats never postpone review, errors bring it back', () => {
  const day = 86400000
  let a = study(0, 'E', undefined, 0, 0)
  expect(a.due).toBe(day)
  expect(study(0, 'E', a, 5, 0).due).toBe(day)
  for (const days of [3, 7, 14, 14]) {
    const now = a.due
    a = study(0, 'E', a, now, 10)
    expect(a.due).toBe(now + days * day)
  }
  const b = study(0, 'G', a, a.due, 5)
  expect(b.due).toBe(b.time)
  expect(latest([b, a]).get(0)).toEqual(b)
})
test('circle and chord inversion preserve the correct labels and pitch classes', () => {
  expect(wheel[1]).toBe('G')
  expect(relatives[1]).toBe('Em')
  expect(voicing([0, 4, 7, 10], 60, 2)).toEqual([67, 70, 72, 76])
})
