import { harmonicaOffset, soundingName, writtenTonic } from './notation'
import type { Sheet } from './scoreFiles'

export type HarmonicaTuning = {
  mode: 'c' | 'original' | 'custom'
  semitones: number
}
export const defaultTuning: HarmonicaTuning = { mode: 'c', semitones: 0 }

// Anchor the whole arrangement to the opening key, including when the user
// starts in a later measure. Never retune a modulation or another part separately.
export function harmonicaKey(sheet: Pick<Sheet, 'steps' | 'tonicOctave'>, tuning = defaultTuning) {
  const fifths = sheet.steps[0]?.fifths ?? 0
  const tonic = writtenTonic(fifths, sheet.tonicOctave)
  const base = harmonicaOffset('harmonica', sheet.tonicOctave)
  const transpose =
    tuning.mode === 'c' ? 72 - tonic.midi - base : tuning.mode === 'custom' ? tuning.semitones : 0
  const shift = base + transpose
  return {
    shift,
    transpose,
    written: tonic.name,
    sounding: soundingName(tonic.midi, tonic.name, shift, fifths),
  }
}
