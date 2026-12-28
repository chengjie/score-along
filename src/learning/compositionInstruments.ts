import { pianoKey } from './piano'
import { harp, holes, type Reed } from '../music'
import { practiceSounds, type PracticeSound } from '../tones'
import { keyNote } from './instrumentKeys'
import { positions, type Tuning } from './instruments'

export type CompositionInstrument = PracticeSound
export const instrumentNames: Record<CompositionInstrument, string> = {
  piano: '钢琴',
  guitar: '吉他',
  harmonica: '口琴',
}

type Fret = ReturnType<typeof positions>[number]
export type InstrumentNote = { midi: number; reed?: Reed; fret?: Fret }

const boards = {
  standard: positions('standard'),
  dropD: positions('dropD'),
  openG: positions('openG'),
}
export function guitarRows(tuning: Tuning) {
  return Array.from({ length: 6 }, (_, i) => boards[tuning].filter((p) => p.string === i + 1))
}

// Keep every fingering, including the neighbouring unisons. The slide on the
// last draw is user configurable and can't be inferred by adding a semitone.
export function reedRows(slide: boolean, topD: boolean) {
  return [false, true].map((draw) =>
    holes.map((hole) => {
      const reed = { hole, draw, slide }
      return { reed, midi: harp(reed, topD), alternate: harp({ ...reed, slide: !slide }, topD) }
    }),
  )
}

// A transposition preview checks every pitch, even for a long selection.
const playableReeds = [false, true].map(
  (topD) =>
    new Set(
      reedRows(false, topD)
        .flat()
        .flatMap(({ midi, alternate }) => [midi, alternate]),
    ),
)
export function playable(
  midi: number,
  instrument: CompositionInstrument,
  tuning: Tuning = 'standard',
  topD = false,
) {
  if (instrument === 'guitar') return boards[tuning].some((f) => f.midi === midi)
  if (instrument === 'harmonica') return playableReeds[Number(topD)].has(midi)
  return !!pianoKey(midi)
}

// Only explicit attacks produce a note. String selection, moving between
// holes, changing the slide and octave navigation never reach the score.
export function instrumentKey(
  code: string,
  instrument: CompositionInstrument,
  base: number,
  stringNo: number,
  tuning: Tuning,
  slide: boolean,
  topD: boolean,
): InstrumentNote | undefined {
  const key = keyNote(code, practiceSounds.indexOf(instrument), base, stringNo, tuning)
  if (!key) return
  if (key.kind === 'harmonica') {
    const reed = { hole: key.hole, draw: key.draw, slide }
    return { reed, midi: harp(reed, topD) }
  }
  if (key.kind === 'guitar') return { fret: key, midi: key.midi }
  return { midi: key.midi }
}
