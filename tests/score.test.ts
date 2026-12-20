import { expect, test } from 'vitest'
import { flatten, layout, toXml } from '../src/learning/editor'
import { writtenPitch, advance, pitch, atBeat, type Step } from '../src/learning/score'
test('tempo change preserves beat and fractional loop overshoot', () => {
  const pos = advance(1, 500, 60, 1, 4, true)
  expect(advance(pos, 500, 120, 1, 4, true)).toBe(2.5)
  expect(advance(3.5, 500, 120, 1, 4, true)).toBe(1.5)
  expect(advance(3.5, 500, 120, 1, 4, false)).toBe(4)
  expect(atBeat([{ start: 0 }, { start: 0.25 }, { start: 2 }] as Step[], 0.25)).toBe(1)
})
test('written accidentals preserve spelling even with equivalent fingering', () => {
  expect(pitch('D', -1, 4)).toEqual({ midi: 61, name: 'D♭4' })
  expect(pitch('C', 1, 4).midi).toBe(61)
  expect(() => pitch('G', 0.5, 4)).toThrow()
})
test('an exclusive selection end never invents another beat', async () => {
  const { beatNumber } = await import('../src/learning/score')
  const s = { start: 3, length: 2, offset: 1, unit: 0.5 } as Step
  expect(beatNumber(s, 3)).toBe(3)
  expect(beatNumber(s, 4.99999)).toBe(6)
  expect(beatNumber(s, 5)).toBe(6)
})

test('keeps original staff spelling and clef in the editor, invalidates stale spellings on transposition', () => {
  const source = [
    {
      ...layout([{ midi: 49, length: 1, chord: [58] }], 4, 0)[0],
      name: 'D♭3',
      chordNames: ['B♭3'],
      clef: 'bass' as const,
    },
  ]
  const draft = flatten(source)
  const copy = layout(draft, 4, 0)
  expect(copy[0]).toMatchObject({ name: 'D♭3', chordNames: ['B♭3'], clef: 'bass' })
  const xml = toXml(copy, 80)
  expect(xml).toContain('<clef><sign>F</sign><line>4</line></clef>')
  expect(xml).toContain('<step>D</step><alter>-1</alter>')
  expect(xml).toContain('<step>B</step><alter>-1</alter>')
  const moved = layout(draft, 4, 1)
  expect(moved[0]).toMatchObject({ name: 'D3', clef: 'bass', chord: [59] })
  expect(toXml(moved, 80)).not.toContain('<alter>-1</alter>')
})
test('reads double accidentals, explicit naturals and the whole MIDI range', () => {
  expect(writtenPitch(64, 'F♭4')).toMatchObject({ step: 'F', alter: -1 })
  expect(writtenPitch(60, 'B♯3')).toMatchObject({ step: 'B', alter: 1, octave: 3 })
  expect(writtenPitch(60, 'D𝄫4')).toMatchObject({ step: 'D', alter: -2 })
  expect(writtenPitch(62, 'C𝄪4')).toMatchObject({ step: 'C', alter: 2 })
  expect(writtenPitch(64, 'E♮4')).toMatchObject({ step: 'E', alter: 0, explicit: true })
  for (let n = 0; n <= 127; n++) {
    const { step, alter, octave } = writtenPitch(n)
    expect(pitch(step, alter, octave).midi).toBe(n)
  }
})
