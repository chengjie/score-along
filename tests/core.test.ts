import { expect, test } from 'vitest'
import { Hold, harp, label, fingerings, holes, reference } from '../src/music'
import { frequencyToNote } from '../src/utils/noteUtils'
import { normalize, progress, type Attempt } from '../src/learning/progress'

test('C solo chart, both top-hole variants, all fingerings round trip', () => {
  const chart = [
    [60, 64, 67, 72, 72, 76, 79, 84, 84, 88, 91, 96],
    [62, 65, 69, 71, 74, 77, 81, 83, 86, 89, 93, 95],
    [61, 65, 68, 73, 73, 77, 80, 85, 85, 89, 92, 97],
    [63, 66, 70, 72, 75, 78, 82, 84, 87, 90, 94, 96],
  ]
  chart.forEach((row, i) =>
    holes.forEach((hole) => {
      const reed = { hole, slide: i >= 2, draw: i % 2 === 1 }
      expect(harp(reed)).toBe(row[hole - 1])
      expect(fingerings(harp(reed), false)).toContainEqual(reed)
      expect(fingerings(harp(reed, true), true)).toContainEqual(reed)
    }),
  )
  expect(label(harp({ hole: 12, draw: true, slide: true }, true))).toBe('D7')
  expect(fingerings(72, false)).toHaveLength(3)
})
test.each([30, 60, 100, 120])('time invariance at %i fps', (fps) => {
  const hold = new Hold(440, 25)
  for (let i = 0; i <= fps * 3; i++) hold.push((i * 1000) / fps, 440)
  expect(hold.done).toBe(true)
  expect(hold.score).toBe(100)
})
test('silence, wrong octave, suspension and calibration', () => {
  const hold = new Hold(440, 25)
  hold.push(0, 440)
  hold.push(4000, 440)
  expect(hold.elapsed).toBe(0)
  for (let i = 1; i <= 300; i++) hold.push(4000 + i * 10, i <= 150 ? null : 880)
  expect(hold.score).toBe(0)
  expect(frequencyToNote(reference(69, 442), undefined, 442)?.cents).toBe(0)
})
const day = 86400000
function attempt(skill: string, time: number, passed = true): Attempt {
  return normalize({
    id: String(time),
    skill,
    time,
    target: 60,
    passed,
    score: passed ? 100 : 0,
    duration: 3000,
  } as Attempt)
}
test('lesson unlock, persistence replay and spaced reviews', () => {
  const log = [attempt('holes', 0)]
  expect(progress([], 0).status.get('slide')).toBe('locked')
  expect(progress(log, 0).status.get('slide')).toBe('available')
  expect(progress(log, day).due).toEqual(['holes'])
  log.unshift(attempt('holes', day, false))
  expect(progress(log, day).due).toEqual(['holes'])
  log.unshift(attempt('holes', day + 10))
  expect(progress(log, day + 10).due).toEqual([])
  expect(progress(log, 4 * day + 10).due).toEqual(['holes'])
})
test('three scored attempts are required before long-note review', () => {
  const log = [attempt('pitch', 100), attempt('pitch', 0)]
  expect(progress(log, day * 2).due).toEqual([])
  log.unshift(attempt('pitch', 200))
  expect(progress(log, day * 2).due).toEqual(['pitch'])
})
