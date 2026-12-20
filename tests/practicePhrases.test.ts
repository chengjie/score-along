import { expect, test } from 'vitest'
import type { Step } from '../src/learning/score'
import { practicePhraseIndex, practicePhrases } from '../src/learning/practicePhrases'

// One placeholder pitch, no playback. A row represents a bar of unit beats.
function bars(...lengths: number[]): Step[] {
  let start = 0
  return lengths.flatMap((length, i) =>
    Array.from({ length }, (_, offset) => ({
      start: start++,
      offset,
      length: 1,
      unit: 1,
      beats: 4,
      bar: String(i + 1),
      name: '',
      midi: 60,
      slur: '',
      tieIn: false,
      tieOut: false,
    })),
  )
}

test('two full bars per phrase, keeping a pickup and a short final measure', () => {
  const steps = bars(1, 4, 4, 4, 4, 2)
  steps.forEach((s) => {
    s.bar = 'A'
  })
  const ranges = practicePhrases(steps)
  expect(ranges).toEqual([
    { left: 0, right: 8 },
    { left: 9, right: 16 },
    { left: 17, right: 18 },
  ])
  expect(practicePhraseIndex(ranges, 8)).toBe(0)
  expect(practicePhraseIndex(ranges, 9)).toBe(1)
  expect(practicePhraseIndex(ranges, 18)).toBe(2)
  expect(practicePhraseIndex(ranges, 19)).toBe(-1)
})

test('do not cut across tied notes or a slur even with a manual breath', () => {
  const steps = bars(4, 4, 4)
  steps[7].tieOut = steps[8].tieIn = true
  steps[8].tieOut = steps[9].tieIn = true
  steps[2].slur = '连奏起'
  steps[3].slur = '连奏'
  steps[4].slur = '连奏止'
  expect(practicePhrases(steps, [3, 8])).toEqual([
    { left: 0, right: 4 },
    { left: 5, right: 9 },
    { left: 10, right: 11 },
  ])
})

test('lyrics, rests and manual breath marks can select a shorter practice unit', () => {
  const steps = bars(4, 4, 4)
  steps[0].midi = steps[4].midi = steps[5].midi = steps[11].midi = null
  steps[2].lyric = '。'
  const before = structuredClone(steps)
  expect(practicePhrases(steps, [9])).toEqual([
    { left: 0, right: 2 },
    { left: 3, right: 5 },
    { left: 6, right: 8 },
    { left: 9, right: 11 },
  ])
  expect(steps).toEqual(before)
})

test('no selectable phrase consists only of rests', () => {
  const steps = bars(4, 4, 4, 4)
  for (const step of steps) step.midi = null
  expect(practicePhrases(steps)).toEqual([])
  expect(practicePhraseIndex([], 0)).toBe(-1)
  steps[8].midi = 60
  expect(practicePhrases(steps, [2, 5, 12])).toEqual([{ left: 0, right: 15 }])
})

test('a meter change starts a new phrase without a fixed tempo dependency', () => {
  const steps = bars(4, 3, 3)
  for (const step of steps.slice(4)) step.beats = 3
  expect(practicePhrases(steps)).toEqual([
    { left: 0, right: 3 },
    { left: 4, right: 9 },
  ])
})
