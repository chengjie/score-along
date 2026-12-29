import { tr } from '../i18n'
import { label, names, reedText, type Reed } from '../music'
import { GUITAR_TUNINGS } from '../utils/guitarTunings'
import type { Step } from './score'
import type { Mark } from './scoreFiles'
import { validFinger } from './scoreMarks'
import { pianoKey } from './piano'
import { maxHarmonicaTranspose } from './harmonicaShift'

export { pianoKey }

export function barRangeLabel(first: string, last: string, compact = false) {
  if (first === last) return tr(compact ? 'scorePractice.shortBar' : 'recorder.bar', { v0: first })
  return tr(compact ? 'scorePractice.shortBars' : 'scorePractice.measureRange', { v0: first, v1: last })
}

export function noteRangeLabel(start: number, end: number) {
  return start === end
    ? tr('scanScore.note', { v0: start + 1 })
    : tr('scorePractice.noteRange', { v0: start + 1, v1: end + 1 })
}

export type ScoreInstrument = 'harmonica' | 'voice' | 'piano' | 'guitar'
export type { NoteFeedback } from './scoreFeedback'

// A short excerpt and a longer phrase can begin on the same note.
export function bookmarkFlags(marks: Mark[]) {
  const flags: Record<number, { difficult: boolean; text: string }> = {}
  for (const m of marks) {
    const prior = flags[m.left]
    const label = [
      m.difficult ? tr('scoreGuide.trickySpot') : tr('scoreGuide.bookmark'),
      m.name,
      m.memo,
    ]
      .filter(Boolean)
      .join(' · ')
    flags[m.left] = {
      difficult: !!(prior?.difficult || m.difficult),
      text: prior ? prior.text + ' ／ ' + label : label,
    }
  }
  return flags
}
export type BookmarkFlags = ReturnType<typeof bookmarkFlags>

// Prefer an octave change from the current performance key, but keep the
// resulting custom value within the range measured from the original key.
export function playableShift(steps: Step[], playable: (midi: number) => boolean, current = 0) {
  const notes = [...new Set(steps.flatMap((s) => (s.midi === null ? [] : [s.midi])))]
  const checked = new Map<number, boolean>()
  function available(midi: number) {
    if (midi < 0 || midi > 127) return false
    if (!checked.has(midi)) checked.set(midi, playable(midi))
    return checked.get(midi)
  }
  const shifts = Array.from(
    { length: 2 * maxHarmonicaTranspose + 1 },
    (_, i) => i - maxHarmonicaTranspose - current,
  )
  shifts.sort((a, b) => Number(!!(a % 12)) - Number(!!(b % 12)) || Math.abs(a) - Math.abs(b) || b - a)
  return shifts.find((shift) => notes.every((midi) => available(midi + shift)))
}

export const layersFor = {
  harmonica: ['口琴谱', '上排是推荐孔号，下排是吹或吸。标「推」时按下推键，其余松开。'],
  piano: ['钢琴键位', '下方是 88 键钢琴从左至右的键号，黑底表示黑键。音符上方的指法取自谱面。'],
  guitar: ['六线谱', '标准调弦，最上方是一弦，0 表示空弦。自动推荐单音低把位，和弦标记取自谱面。'],
  voice: ['唱名', '按实唱音高标注固定唱名与目标音，五线谱和简谱保留原谱。'],
} as const

// Keep the virtual page estimate, engraved barlines and note buttons aligned.
export function guideHeight(instrument?: ScoreInstrument) {
  return instrument === 'guitar' ? 74 : instrument === 'harmonica' ? 40 : 32
}

// Single-note tab uses sounding pitch. Prefer the lowest available fret
// consistently, including across line wraps and held notes.
export const lastFret = 20
export function fretFor(midi: number | null) {
  if (midi === null) return
  const opens = GUITAR_TUNINGS.standard.midi
  for (let i = opens.length - 1; i >= 0; i--) {
    const fret = midi - opens[i]
    if (fret >= 0 && fret <= lastFret) return { string: 6 - i, fret }
  }
}

export function singingGuide(midi: number | null, shift = 0, freeOctave = false) {
  if (midi === null) return
  const m = midi + shift
  return { syllable: names[((m % 12) + 12) % 12], target: label(m, !freeOctave) }
}

// Keep printed annotations separate from computed positions. A rest can
// carry a printed harmony, but it never has a finger or a sounding pitch.
export function scoreMark(step: Step, instrument?: ScoreInstrument, breath = false) {
  if (instrument === 'piano' && step.midi !== null && validFinger(step.fingering))
    return tr('scoreGuide.fingerNumber', { v0: step.fingering })
  if (instrument === 'guitar') return step.harmony ?? ''
  if (breath && (instrument === 'voice' || instrument === 'harmonica'))
    return tr('scorePractice.breathe')
  return ''
}

export function noteGuide(
  step: Step,
  instrument: ScoreInstrument,
  shift = 0,
  freeOctave = false,
  reed?: Reed | null,
) {
  if (instrument === 'harmonica') {
    if (reed === undefined || step.midi === null) return ''
    return reed ? reedText(reed) : tr('miniHarmonica.outsideHarmonicaRange')
  }
  const mark = scoreMark(step, instrument)
  const printed = mark ? tr('compositionActions.written') + mark + ' · ' : ''
  if (step.midi === null) return printed + tr('common.rest')
  switch (instrument) {
    case 'voice': {
      const v = singingGuide(step.midi, shift, freeOctave)!
      return (
        v.syllable + tr('scoreGuide.sing') + v.target + (freeOctave ? tr('scoreGuide.anyOctave') : '')
      )
    }
    case 'piano': {
      const key = pianoKey(step.midi)
      return (
        printed +
        (key
          ? tr('scoreGuide.keyGuide', {
              v0: key.number,
              v1: key.black ? tr('scoreGuide.blackKey') : tr('scoreGuide.whiteKey'),
            })
          : tr('scoreGuide.outsideThe88KeyRange'))
      )
    }
    case 'guitar': {
      const f = fretFor(step.midi)
      if (!f) return printed + tr('scoreGuide.outsideFrets020InStandard')
      return (
        printed +
        (mark ? tr('scoreGuide.suggested') : '') +
        tr('scoreGuide.stringGuide', {
          v0: f.string,
          v1: f.fret ? tr('scoreGuide.fretNumber', { v0: f.fret }) : tr('compositionGuitar.openString'),
        })
      )
    }
  }
}
