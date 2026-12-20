import { label, names } from '../music'
import { GUITAR_TUNINGS } from '../utils/guitarTunings'
import type { Step } from './score'
import type { Mark } from './scoreFiles'
import { validFinger } from './scoreMarks'

export type ScoreInstrument = 'harmonica' | 'voice' | 'piano' | 'guitar'
export type { NoteFeedback } from './scoreFeedback'

// A short excerpt and a longer phrase can begin on the same note.
export function bookmarkFlags(marks: Mark[]) {
  const flags: Record<number, { difficult: boolean; text: string }> = {}
  for (const m of marks) {
    const prior = flags[m.left]
    const label = [m.difficult ? '难点' : '书签', m.name, m.memo].filter(Boolean).join(' · ')
    flags[m.left] = {
      difficult: !!(prior?.difficult || m.difficult),
      text: prior ? prior.text + ' ／ ' + label : label,
    }
  }
  return flags
}
export type BookmarkFlags = ReturnType<typeof bookmarkFlags>

// The editor accepts ±24 semitones. Prefer preserving the key by moving
// whole octaves, then find the smallest shift that fits every melody note.
const shifts = [0, 12, -12, 24, -24]
for (let i = 1; i < 24; i++) if (i !== 12) shifts.push(i, -i)
export function playableShift(steps: Step[], playable: (midi: number) => boolean) {
  const notes = [...new Set(steps.flatMap((s) => (s.midi === null ? [] : [s.midi])))]
  const checked = new Map<number, boolean>()
  function available(midi: number) {
    if (midi < 0 || midi > 127) return false
    if (!checked.has(midi)) checked.set(midi, playable(midi))
    return checked.get(midi)
  }
  return shifts.find((shift) => notes.every((midi) => available(midi + shift)))
}

export const layersFor = {
  harmonica: undefined,
  piano: ['钢琴键位', '下方是 88 键钢琴从左至右的键号，黑底表示黑键。音符上方的指法取自谱面。'],
  guitar: ['六线谱', '标准调弦，最上方是一弦，0 表示空弦。自动推荐单音低把位，和弦标记取自谱面。'],
  voice: ['唱名', '按实唱音高标注固定唱名与目标音，五线谱和简谱保留原谱。'],
} as const

// Single-note tab uses sounding pitch. Prefer the lowest available fret
// consistently, including across line wraps and held notes.
export function fretFor(midi: number | null) {
  if (midi === null) return
  const opens = GUITAR_TUNINGS.standard.midi
  for (let i = opens.length - 1; i >= 0; i--) {
    const fret = midi - opens[i]
    if (fret >= 0 && fret <= 20) return { string: 6 - i, fret }
  }
}

export function pianoKey(midi: number | null) {
  if (midi !== null && midi >= 21 && midi <= 108)
    return { number: midi - 20, black: [1, 3, 6, 8, 10].includes(midi % 12) }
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
    return step.fingering + ' 指'
  if (instrument === 'guitar') return step.harmony ?? ''
  if (breath && (instrument === 'voice' || instrument === 'harmonica')) return '换气'
  return ''
}

export function noteGuide(step: Step, instrument: ScoreInstrument, shift = 0, freeOctave = false) {
  if (instrument === 'harmonica') return ''
  const mark = scoreMark(step, instrument)
  const printed = mark ? '谱面 ' + mark + ' · ' : ''
  if (step.midi === null) return printed + '休止'
  switch (instrument) {
    case 'voice': {
      const v = singingGuide(step.midi, shift, freeOctave)!
      return v.syllable + ' · 实唱 ' + v.target + (freeOctave ? '（自由八度）' : '')
    }
    case 'piano': {
      const key = pianoKey(step.midi)
      return (
        printed +
        (key ? '第 ' + key.number + ' 键 · ' + (key.black ? '黑键' : '白键') : '超出 88 键音域')
      )
    }
    case 'guitar': {
      const f = fretFor(step.midi)
      if (!f) return printed + '超出标准调弦 0–20 品'
      return printed + (mark ? '推荐 ' : '') + f.string + ' 弦 · ' + (f.fret ? f.fret + ' 品' : '空弦')
    }
  }
}
