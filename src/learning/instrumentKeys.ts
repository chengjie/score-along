import type { Reed } from '../music'
import { GUITAR_TUNINGS } from '../utils/guitarTunings'
import type { Tuning } from './instruments'

// Physical ANSI positions. The printed shortcuts and the decoder share these lists.
export const blowKeys = [...'1234567890-=']
export const drawKeys = [...'QWERTYUIOP[]']
export const pianoKeys = [...'ZSXDCVGBHNJM', ...'Q2W3ER5T6Y7UI']
export const fretKeys = [...drawKeys, '\\']
export const keyboardPref = 'studio.computerKeys'
const punctuation = new Map([
  ['Minus', '-'],
  ['Equal', '='],
  ['BracketLeft', '['],
  ['BracketRight', ']'],
  ['Backslash', '\\'],
])
function keyLabel(code: string) {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3)
  if (/^Digit\d$/.test(code)) return code.slice(5)
  return punctuation.get(code) ?? ''
}
export type KeyNote = { id: string } & (
  | { kind: 'harmonica'; hole: number; draw: boolean }
  | { kind: 'piano'; midi: number }
  | { kind: 'guitar'; string: number; fret: number; midi: number }
)

export function keyNote(
  code: string,
  instrument: number,
  base: number,
  stringNo: number,
  tuning: Tuning,
): KeyNote | undefined {
  const key = keyLabel(code)
  if (instrument === 0) {
    const draw = drawKeys.includes(key)
    const hole = (draw ? drawKeys : blowKeys).indexOf(key) + 1
    if (hole) return { id: 'reed', kind: 'harmonica', hole, draw }
  }
  if (instrument === 1) {
    const offset = pianoKeys.indexOf(key)
    if (offset !== -1) return { id: 'key-' + (base + offset), kind: 'piano', midi: base + offset }
  }
  if (instrument === 2) {
    const open = /^[1-6]$/.test(key)
    const string = open ? Number(key) : stringNo
    const fret = open ? 0 : fretKeys.indexOf(key)
    const nut = GUITAR_TUNINGS[tuning].midi[6 - string]
    if (fret >= 0 && nut !== undefined)
      return { id: 'string-' + string, kind: 'guitar', string, fret, midi: nut + fret }
  }
}

export function moveReed(code: string, reed: Reed): Reed | undefined {
  if (code === 'ArrowRight' || code === 'ArrowLeft')
    return { ...reed, hole: Math.min(12, Math.max(1, reed.hole + (code === 'ArrowRight' ? 1 : -1))) }
  if (code === 'ArrowUp' || code === 'ArrowDown') return { ...reed, draw: code === 'ArrowDown' }
}

// Keep the original key-to-string binding even when the active string changes.
// An older key release must not cut off the new note on that string.
export function activeNotes(held: ReadonlyMap<string, KeyNote>) {
  const voices = new Map<string, KeyNote>()
  for (const note of held.values()) {
    voices.delete(note.id)
    voices.set(note.id, note)
  }
  return voices
}
