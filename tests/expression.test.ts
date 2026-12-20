import { it, expect } from 'vitest'
import { gesture, evaluate } from '../src/learning/expression'
it('uses relative loudness, onset targets, silences and free timing', () => {
  for (let mode = 0; mode < 9; mode++) {
    const points = gesture(mode, 60, 2).flatMap((s) =>
      Array.from({ length: s.ms / 10 }, (_, i) => {
        const silent = mode === 5 && i >= 50
        return {
          t: s.start + i * 10,
          midi: silent ? null : s.note,
          db: silent ? -90 : -45 + s.level * 3,
        }
      }),
    )
    const r = evaluate(mode, 60, 2, points, 25)!
    if (mode === 8) expect(r.score).toBeNull()
    else expect(r.score).toBeGreaterThan(93)
    expect(
      evaluate(
        mode,
        60,
        2,
        points.filter((_, i) => i % 20 === 0),
        25,
      ),
    ).toBeUndefined()
    if (mode === 2)
      expect(
        evaluate(
          mode,
          60,
          2,
          points.map((x) => ({ ...x, db: -50 - x.db })),
          25,
        )?.expression,
      ).toBe(0)
  }
})
