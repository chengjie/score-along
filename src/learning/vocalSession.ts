import type { Step } from './score'
import { transposeHarmony } from './scoreMarks'
import type { Sheet } from './scoreFiles'
import type { Activity } from './studio'
import type { Item } from './shelf'
import type { VocalGrade } from './vocal'
import type { VocalRegister } from './vocalShift'
import { pitchName, keyFor } from './notation'

export type Guide = 'lane' | 'staff' | 'numbers' | 'lyrics'
export type SongSetup = Item & {
  kind: 'vocalSetup'
  sheet: string
  bpm: number
  register: VocalRegister
  transpose: number
  lrc: string
  offset: number
}
export function setupFor(sheet: Sheet): SongSetup {
  return {
    kind: 'vocalSetup',
    id: 'vs-' + sheet.id,
    sheet: sheet.id,
    time: Date.now(),
    bpm: sheet.bpm,
    register: 'original',
    transpose: 0,
    lrc: '',
    offset: 0,
  }
}
export type LineGrade = VocalGrade & { index: number; start: number; end: number }
// Legacy 5.x results can be decoded from old backups, never created during practice.
export type VocalResult = {
  sheet: string
  bpm: number
  register: VocalRegister
  transpose: number
  a4: number
  guide: Guide | 'exam'
  layout: string
  start: number
  end: number
  mode: 'song' | 'phrase' | 'echo' | 'exam'
  lines: LineGrade[]
  trace: [number, number | null][]
}
export type VocalEntry = Activity & { target: 'vocal'; vocal: VocalResult }
export const lastVocalSong = 'studio.vocal.last'
export const vocalMinutes = 'studio.vocal.minutes'
export const guideNames: Record<Guide, string> = {
  lane: '音高轨道',
  staff: '五线谱',
  numbers: '简谱',
  lyrics: '只看歌词',
}
export function registerFits(steps: Step[], shift: number) {
  const fits = (m: number) => Number.isInteger(m + shift) && m + shift >= 0 && m + shift <= 127
  return steps.every(
    (s) => (s.midi === null || fits(s.midi)) && (s.grace === undefined || fits(s.grace)),
  )
}
export function shiftedSteps(steps: Step[], shift: number): Step[] {
  return steps.map((s) => {
    const midi = s.midi === null ? null : s.midi + shift
    const fifths = shift % 12 ? transposeKey(s.fifths ?? 0, shift) : s.fifths
    return {
      ...s,
      midi,
      name: midi === null ? s.name : shift ? pitchName(midi, fifths) : s.name,
      chord: undefined,
      chordNames: undefined,
      harmony: transposeHarmony(s.harmony, shift, fifths),
      fingering: shift % 12 ? undefined : s.fingering,
      grace: s.grace === undefined ? undefined : s.grace + shift,
      fifths,
    }
  })
}
function transposeKey(fifths: number, shift: number) {
  const pc = (((7 * fifths + shift) % 12) + 12) % 12
  return keyFor(pc)
}
export function vocalRange(steps: Step[], low: number, high: number) {
  const notes = steps.filter((s) => s.midi !== null)
  if (!notes.length) return null
  const min = Math.min(...notes.map((s) => s.midi!)),
    max = Math.max(...notes.map((s) => s.midi!))
  const total = notes.reduce((t, s) => t + s.length, 0)
  function fit(shift: number) {
    const covered = notes.reduce(
      (t, s) => t + (s.midi! + shift >= low && s.midi! + shift <= high ? s.length : 0),
      0,
    )
    return Math.round((100 * covered) / total)
  }
  const shifts = [0, -12, 12, ...Array.from({ length: 23 }, (_, i) => i - 11)]
  const best = shifts
    .filter((s) => registerFits(steps, s))
    .sort(
      (a, b) =>
        fit(b) - fit(a) || Number(a % 12 !== 0) - Number(b % 12 !== 0) || Math.abs(a) - Math.abs(b),
    )[0]
  return { min, max, fit, best }
}
export function totalGrade(lines: LineGrade[]) {
  if (!lines.length || lines.every((l) => l.score === null)) return null
  const total = lines.reduce((n, l) => n + l.end - l.start, 0)
  return Math.round(
    lines.reduce((n, l) => n + (l.score ?? 0) * (l.end - l.start), 0) / Math.max(0.001, total),
  )
}
export function fmtTime(time: number) {
  const t = Math.max(0, Math.floor(time))
  return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0')
}
function validSetup(x: Pick<SongSetup, 'bpm' | 'register' | 'sheet' | 'transpose'>) {
  return (
    typeof x.sheet === 'string' &&
    !!x.sheet &&
    x.sheet.length <= 128 &&
    Number.isFinite(x.bpm) &&
    x.bpm >= 30 &&
    x.bpm <= 200 &&
    ['original', 'lower', 'higher', 'free'].includes(x.register) &&
    Number.isInteger(x.transpose) &&
    Math.abs(x.transpose) <= 12
  )
}
export function validSongSetup(x: SongSetup) {
  return (
    validSetup(x) &&
    typeof x.lrc === 'string' &&
    x.lrc.length <= 200000 &&
    Number.isFinite(x.offset) &&
    Math.abs(x.offset) <= 60
  )
}
export function validVocalResult(x: VocalResult) {
  const score = (n: number) => Number.isFinite(n) && n >= 0 && n <= 100
  if (
    !x ||
    !validSetup(x) ||
    !Number.isFinite(x.a4) ||
    x.a4 < 400 ||
    x.a4 > 480 ||
    typeof x.layout !== 'string' ||
    typeof x.guide !== 'string' ||
    (x.guide !== 'exam' && !Object.hasOwn(guideNames, x.guide)) ||
    !['phrase', 'song', 'echo', 'exam'].includes(x.mode) ||
    !Number.isFinite(x.start) ||
    !Number.isFinite(x.end) ||
    x.start < 0 ||
    x.end <= x.start ||
    x.end - x.start > 600.001 ||
    !Array.isArray(x.lines) ||
    !x.lines.length ||
    x.lines.length > 5000 ||
    !Array.isArray(x.trace) ||
    x.trace.length > 25000
  )
    return false
  let priorIndex = -1,
    priorEnd = x.start
  for (const r of x.lines) {
    if (
      !r ||
      !Number.isInteger(r.index) ||
      r.index <= priorIndex ||
      r.index >= 5000 ||
      !Number.isFinite(r.start) ||
      !Number.isFinite(r.end) ||
      r.start < 0 ||
      r.start + 0.001 < priorEnd ||
      r.end <= r.start ||
      r.end > x.end + 0.001 ||
      !(r.score === null || score(r.score)) ||
      ![r.pitch, r.rhythm, r.coverage, r.duration, r.stability].every(score) ||
      !Number.isFinite(r.bias) ||
      ![r.onsetMs, r.earlyMs, r.slideCents, r.vibratoHz].every(
        (v) => v === undefined || Number.isFinite(v),
      ) ||
      !Array.isArray(r.tips) ||
      !r.tips.every((t) => typeof t === 'string')
    )
      return false
    priorEnd = r.end
    priorIndex = r.index
  }
  let last = -1
  for (const point of x.trace) {
    if (!Array.isArray(point) || point.length !== 2) return false
    const [time, midi] = point
    if (
      !Number.isSafeInteger(time) ||
      time <= last ||
      time < Math.round(x.start * 1000) ||
      time > Math.round(x.end * 1000) ||
      !(midi === null || (Number.isFinite(midi) && midi >= 0 && midi <= 127))
    )
      return false
    last = time
  }
  return true
}
