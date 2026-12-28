import { expect, it } from 'vitest'
import {
  activeNotes,
  blowKeys,
  drawKeys,
  firstPianoBase,
  fretKeys,
  keyNote,
  lastPianoBase,
  moveReed,
  pianoBase,
  pianoKeys,
  pianoWindow,
  type KeyNote,
} from '../src/learning/instrumentKeys'
import { positions } from '../src/learning/instruments'
import { harp } from '../src/music'

const codes: Record<string, string> = {
  ',': 'Comma',
  '.': 'Period',
  '-': 'Minus',
  '=': 'Equal',
  '[': 'BracketLeft',
  ']': 'BracketRight',
  '\\': 'Backslash',
}
function code(key: string) {
  return codes[key] ?? (key.match(/[0-9]/) ? 'Digit' + key : 'Key' + key)
}
const map = (key: string, i: number, base = 60) => keyNote(code(key), i, base, 1, 'standard')

it('maps all 48 reed positions without collapsing identical pitches', () => {
  for (const topD of [false, true]) {
    const pitches: number[] = []
    for (const slide of [false, true]) {
      for (const [draw, row] of [
        [false, blowKeys],
        [true, drawKeys],
      ] as const) {
        expect(row.length).toBe(12)
        row.forEach((k, index) => {
          const n = map(k, 0)
          if (n?.kind !== 'harmonica') throw Error(k)
          expect(n).toMatchObject({ draw, hole: index + 1 })
          pitches.push(harp({ ...n, slide }, topD))
        })
      }
    }
    expect(pitches.slice(0, 5)).toEqual([60, 64, 67, 72, 72])
    expect(pitches.slice(12, 16)).toEqual([62, 65, 69, 71])
    expect(pitches[11]).toBe(96)
    expect(pitches[35]).toBe(97)
    expect(pitches[47]).toBe(topD ? 98 : 96)
  }
  expect(map('S', 0)).toBeUndefined()
})
it('keeps the 25 C-to-C positions in every piano window', () => {
  expect(new Set(pianoKeys).size).toBe(25)
  for (const base of [24, 36, 48, 60, 72, 84]) {
    const seen = new Set<string>()
    pianoKeys.forEach((label, i) => {
      const n = map(label, 1, base)
      expect(n).toMatchObject({ kind: 'piano', midi: base + i })
      seen.add(n!.id)
    })
    expect(seen.size).toBe(25)
  }
  expect(map('S', 1)).toMatchObject({ midi: 61 })
  expect(map('Q', 1)).toMatchObject({ midi: 72 })
  expect(map('=', 1)).toBeUndefined()
})
it('includes the A0, A♯0 and B0 extension only at the bottom of the keyboard', () => {
  expect([firstPianoBase, lastPianoBase]).toEqual([24, 84])
  expect(pianoWindow(24)).toMatchObject({ low: 21, high: 48 })
  expect(pianoWindow(84)).toMatchObject({ low: 84, high: 108 })
  for (const [i, key] of [...',L.'].entries()) {
    expect(map(key, 1, 24)).toMatchObject({ midi: 21 + i })
    expect(map(key, 1, 36)).toBeUndefined()
  }
})
it('can focus and play every piano key using the shortcut printed on that key', () => {
  for (let midi = 21; midi <= 108; midi++) {
    const base = pianoBase(midi)
    const { low, keys } = pianoWindow(base)
    const key = keys[midi - low]
    expect(map(key, 1, base)).toEqual({ kind: 'piano', id: 'key-' + midi, midi })
  }
  expect(pianoBase(84)).toBe(60)
  expect(pianoBase(84, 88)).toBe(84)
  expect(pianoBase(20)).toBe(24)
  expect(pianoBase(109)).toBe(84)
})
it('uses the actual string and fret under all tunings, with one sound per string', () => {
  expect(fretKeys).toHaveLength(13)
  for (const tuning of ['standard', 'dropD', 'openG'] as const) {
    const ids = new Set<string>()
    for (const p of positions(tuning)) {
      const n = keyNote(code(fretKeys[p.fret]), 2, 60, p.string, tuning)
      expect(n).toMatchObject(p)
      ids.add(n!.id)
      if (!p.fret) expect(keyNote('Digit' + p.string, 2, 60, 1, tuning)).toEqual(n)
    }
    expect(ids.size).toBe(6)
  }
})
it('keeps the newest pressed key per voice and returns to the previous position on release', () => {
  const held = new Map<string, KeyNote>()
  held.set('Digit1', map('1', 0)!)
  held.set('KeyW', map('W', 0)!)
  expect([...activeNotes(held).values()]).toEqual([map('W', 0)])
  held.delete('KeyW')
  expect([...activeNotes(held).values()]).toEqual([map('1', 0)])
  held.clear()
  for (const k of ['1', '2', 'W']) held.set(k, map(k, 2)!)
  expect(activeNotes(held).size).toBe(2)
  held.delete('1')
  expect(activeNotes(held).size).toBe(2)
})
it('keeps keyboard navigation bounded and ignores unassigned keys', () => {
  const r = { hole: 1, slide: true, draw: false }
  expect(moveReed('ArrowLeft', r)).toEqual(r)
  expect(moveReed('ArrowRight', { ...r, hole: 12 })?.hole).toBe(12)
  expect(moveReed('ArrowDown', r)).toMatchObject({ draw: true, slide: true })
  for (const i of [0, 1, 2])
    for (const k of ['Enter', 'MetaLeft', 'Numpad1', 'Digit', 'Tab', 'Key', 'Escape', ''])
      expect(keyNote(k, i, 60, 6, 'standard')).toBeUndefined()
})
