import { test, expect } from 'vitest'
import { Follower, compare, targets } from '../src/learning/follow'
import type { Step } from '../src/learning/score'
import { reference } from '../src/music'
const steps = [60, 62, null, 64, 64, 67].map(
  (midi, i) =>
    ({
      midi,
      start: i,
      length: 1,
      bar: String(1 + Math.floor(i / 4)),
      offset: i % 4,
      tieIn: i === 4,
      tieOut: i === 3,
    }) as Step,
)
const hit = (midi: number, begin: number, ms = 1000) => ({ midi, begin, end: begin + ms, ms })
test('compares pitch and signed timing, missing notes, rests, extras and bar scores', () => {
  const r = compare(steps, 0, 5, 60, 25, [
    hit(60, -200),
    hit(63, 1230, 400),
    hit(67, 2000),
    hit(64, 3000, 2000),
  ])
  expect(r.notes.map((n) => n.issues)).toEqual([
    ['抢拍'],
    ['错音', '拖拍', '时值短'],
    ['多奏'],
    [],
    [],
    ['漏音'],
  ])
  expect(r.bars.map((b) => b.left)).toEqual([0, 4])
  expect(r.bars[1].score).toBe(50)
})
test('ties combine, including a partial selection beginning on a continuation', () => {
  expect(targets(steps, 0, 5, 60).map((g) => g.end - g.begin)).toEqual([1000, 1000, 2000, 1000])
  expect(targets(steps, 4, 5, 120)[0].begin).toBe(0)
  expect(
    compare(steps, 0, 5, 60, 25, [hit(60, 0), hit(62, 1000), hit(64, 3000, 2000), hit(67, 5000)]).score,
  ).toBe(100)
})
test('matches performed position, rejects spikes and does not count gaps', () => {
  const f = new Follower(steps, 0, 5, 60, 442)
  for (let t = 0; t < 2100; t += 10) {
    if (t >= 500 && t < 950) continue
    f.push(t, reference(t < 1000 ? 60 : 62, 442))
  }
  expect(f.sounds.length).toBe(2)
  expect(f.position).toBe(1)
  expect(f.sounds[0].ms).toBe(490)
  expect(f.observed).toBeLessThan(1700)
})
test('extra onset within a note and wrong octave remain visible', () => {
  const r = compare(steps, 0, 1, 60, 25, [hit(60, 0, 500), hit(60, 600, 160), hit(74, 1000)])
  expect(r.notes[0].issues).toContain('多奏')
  expect(r.notes[1].issues).toContain('错音')
})
test('weights an attack once across a tie and excludes silent rests from the average', () => {
  const good = hit(64, 1000, 2000)
  expect(compare(steps, 2, 5, 60, 25, [good]).score).toBe(50)
  expect(compare(steps, 2, 5, 60, 25, [hit(67, 0), good]).score).toBe(33)
  expect(compare(steps, 2, 4, 60, 25, [good, hit(64, 2000)]).score).toBe(65)
  expect(compare(steps, 2, 2, 60, 25, []).bars).toEqual([])
})
