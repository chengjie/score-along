import { GUITAR_TUNINGS } from '../utils/guitarTunings'
export type KeyLights = { down: number[]; held: number[]; expected: number[] }
export type Tuning = 'standard' | 'dropD' | 'openG'
export const pianoTasks = [[60], [60, 67], [60, 64, 67], [57, 60, 64]]
export function compareKeys(expected: number[], down: number[], held: number[]) {
  const missing = expected.filter((m) => !down.includes(m))
  const extra = [...new Set(down)].filter((m) => !expected.includes(m))
  const sustained = [...new Set(held)].filter((m) => !down.includes(m))
  return { missing, extra, sustained, passed: !missing.length && !extra.length && !sustained.length }
}
export const chords = [
  { name: 'C 大三和弦', frets: [-1, 3, 2, 0, 1, 0] },
  { name: 'G 大三和弦', frets: [3, 2, 0, 0, 0, 3] },
  { name: 'A 小三和弦', frets: [-1, 0, 2, 2, 1, 0] },
]
export function positions(tuning: Tuning) {
  return GUITAR_TUNINGS[tuning].midi.flatMap((open, i) =>
    Array.from({ length: 13 }, (_, f) => ({ string: 6 - i, fret: f, midi: open + f })),
  )
}
