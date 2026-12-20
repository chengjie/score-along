import { it, expect } from 'vitest'
import { inspect } from '../src/learning/analysis'
import { catalog, edition } from '../src/learning/repertoire'
it('identifies returning pitch contours, wide leaps, signature boundaries and rests', () => {
  const steps = edition(catalog[0]).steps
  const a = inspect(steps)
  expect(a.motives.some((group) => group[0].left === 0 && group.length > 1)).toBe(true)
  expect(a.leaps[0].interval).toBeGreaterThanOrEqual(7)
  const b = inspect([
    { ...steps[0], midi: null },
    { ...steps[1], fifths: 2 },
  ])
  expect(b.rests).toBe(1)
  expect(b.signatures[1].key).toContain('Bm')
})
