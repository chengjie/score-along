import { expect, it } from 'vitest'
import { guitarRows, instrumentKey, playable, reedRows } from '../src/learning/compositionInstruments'
import { blowKeys, drawKeys, fretKeys } from '../src/learning/instrumentKeys'
import { fingerings } from '../src/music'

function code(key: string) {
  const punctuation: Record<string, string> = {
    '-': 'Minus',
    '=': 'Equal',
    '[': 'BracketLeft',
    ']': 'BracketRight',
    '\\': 'Backslash',
  }
  return punctuation[key] ?? (/^\d$/.test(key) ? 'Digit' : 'Key') + key
}
it('uses the same C4 on the piano, standard guitar and open first blow reed', () => {
  const piano = instrumentKey('KeyZ', 'piano', 60, 1, 'standard', false, false)
  const guitar = instrumentKey('KeyW', 'guitar', 60, 2, 'standard', false, false)
  const harmonica = instrumentKey('Digit1', 'harmonica', 60, 1, 'standard', false, false)
  expect([piano?.midi, guitar?.midi, harmonica?.midi]).toEqual([60, 60, 60])
  expect(guitar?.fret).toMatchObject({ string: 2, fret: 1 })
  expect(harmonica?.reed).toEqual({ hole: 1, draw: false, slide: false })
})

it('uses the full piano range while keeping Z on C in the lowest octave', () => {
  const midi = (key: string, base: number) =>
    instrumentKey(key, 'piano', base, 1, 'standard', false, false)?.midi
  expect(['Comma', 'KeyL', 'Period', 'KeyZ'].map((key) => midi(key, 24))).toEqual([21, 22, 23, 24])
  expect(midi('Comma', 36)).toBeUndefined()
  expect(midi('KeyI', 84)).toBe(108)
})

it.each([false, true])('keeps blow, draw, slide and repeated fingerings in sync (topD=%s)', (topD) => {
  const positions = [false, true].flatMap((slide) => reedRows(slide, topD).flat())
  expect(positions).toHaveLength(48)
  for (const { midi, reed, alternate } of positions) {
    const key = (reed.draw ? drawKeys : blowKeys)[reed.hole - 1]
    const pick = (slide: boolean) =>
      instrumentKey(code(key), 'harmonica', 60, 1, 'standard', slide, topD)
    expect(pick(reed.slide)).toEqual({ midi, reed })
    expect(pick(!reed.slide)?.midi).toEqual(alternate)
    expect(fingerings(midi, topD)).toContainEqual(reed)
    expect(playable(midi, 'harmonica', 'standard', topD)).toBe(true)
  }
  const unisons = positions.filter((p) => p.midi === 72 && !p.reed.slide)
  expect(unisons.map((p) => p.reed.hole)).toEqual([4, 5])
  expect(positions.at(-1)?.midi).toBe(topD ? 98 : 96)
  expect(playable(98, 'harmonica', 'standard', topD)).toBe(topD)
  expect(playable(59, 'harmonica', 'standard', topD)).toBe(false)
})

it.each(['standard', 'dropD', 'openG'] as const)(
  'matches 6 strings and 13 fret positions for %s',
  (tuning) => {
    const rows = guitarRows(tuning)
    expect(rows).toHaveLength(6)
    for (const [i, row] of rows.entries()) {
      expect(row).toHaveLength(13)
      expect(
        instrumentKey('Digit' + (i + 1), 'guitar', 60, 2, tuning, false, false)?.fret,
      ).toMatchObject(row[0])
      for (const f of row) {
        expect(
          instrumentKey(code(fretKeys[f.fret]), 'guitar', 60, i + 1, tuning, false, false)?.fret,
        ).toMatchObject(f)
        expect(playable(f.midi, 'guitar', tuning)).toBe(true)
      }
    }
    expect(playable(38, 'guitar', tuning)).toBe(tuning !== 'standard')
    expect(playable(76, 'guitar', tuning)).toBe(tuning !== 'openG')
    expect(playable(77, 'guitar', tuning)).toBe(false)
  },
)

it('only maps attacks, leaving navigation and slide controls to the instrument', () => {
  for (const instrument of ['harmonica', 'piano', 'guitar'] as const) {
    for (const key of [
      'ArrowDown',
      'ArrowUp',
      'ArrowLeft',
      'ArrowRight',
      'ShiftLeft',
      'Space',
      'Enter',
    ])
      expect(instrumentKey(key, instrument, 60, 1, 'standard', false, false)).toBeUndefined()
  }
  expect(instrumentKey('KeyS', 'harmonica', 60, 1, 'standard', false, false)).toBeUndefined()
  expect(instrumentKey('Equal', 'piano', 60, 1, 'standard', false, false)).toBeUndefined()
  expect([20, 21, 108, 109].map((m) => playable(m, 'piano'))).toEqual([false, true, true, false])
})
