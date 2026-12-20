import { expect, test } from 'vitest'
import { midiParts, numbered, suggested } from '../src/learning/scoreFiles'
import { harp } from '../src/music'
import type { Step } from '../src/learning/score'
const midi = (body: number[]) =>
  new Uint8Array([
    77,
    84,
    104,
    100,
    0,
    0,
    0,
    6,
    0,
    0,
    0,
    1,
    0,
    96,
    77,
    84,
    114,
    107,
    0,
    0,
    0,
    body.length,
    ...body,
  ])
test('MIDI running status, tempo, rest, partial bars and tied hold', () => {
  const [part] = midiParts(
    midi([0, 255, 81, 3, 7, 161, 32, 96, 144, 60, 90, 131, 0, 60, 0, 0, 255, 47, 0]),
  )
  expect(part.bpm).toBe(120)
  expect(part.steps.map((s) => s.length)).toEqual([1, 3, 1])
  expect(part.steps[1].tieOut && part.steps[2].tieIn).toBe(true)
  expect(part.steps[2].bar).toBe('2')
})
test('MIDI isolates channels and refuses overlap, truncation and invalid times', () => {
  expect(midiParts(midi([0, 144, 60, 90, 0, 145, 61, 90, 96, 128, 60, 0, 0, 129, 61, 0]))).toHaveLength(
    2,
  )
  for (const data of [
    [0, 144, 60, 90, 0, 144, 61, 90, 96, 128, 60, 0, 0, 128, 61, 0],
    [0, 144, 60],
    [0, 255, 1, 127],
    [255, 255, 255, 255, 1],
  ])
    expect(() => midiParts(midi(data))).toThrow()
})
test('routes minimize changes for enharmonic repeats and respect both endings', () => {
  const steps = [71, 72, 72, 74, null, 98].map((midi) => ({ midi }) as Step)
  for (const topD of [true, false]) {
    const route = suggested(steps, topD)
    expect(route[1]).toEqual(route[2])
    expect(route[4]).toBeNull()
    expect(!!route[5]).toBe(topD)
    route.forEach((r, i) => {
      if (r) expect(harp(r, topD)).toBe(steps[i].midi)
    })
  }
  expect(numbered({ midi: 67, fifths: 1 } as Step)).toEqual({ text: '1', oct: 0 })
})
