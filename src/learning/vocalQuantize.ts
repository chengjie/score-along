import { tr } from '../i18n'
import { pitchName } from './notation'
import type { Step } from './score'
import { validCorrection, vocalSeconds, type VocalNote } from './vocalImport'

export const vocalMeters = ['4/4', '3/4', '2/4', '6/8'] as const
export type VocalMeter = (typeof vocalMeters)[number]
export type VocalGrid = {
  /** Quarter notes per minute, including in compound time. */
  bpm: number
  meter: VocalMeter
  /** Seconds from the beginning of the recording to any known downbeat. */
  downbeat: number
  fifths: number
}

const epsilon = 1e-8
// Written lengths in quarters, longest first. Use ties for values such as 5/4 of a beat.
const values = [4, 3, 2, 1.5, 1, 0.75, 0.5, 0.375, 0.25, 0.125, 0.0625, 0.03125]
const snap = (t: number, step: number) => Math.round(t / step) * step

// A triplet must have three distinct attacks and fit as a group in the bar.
// In 6/8 consecutive eighths already form a group of three without a tuplet.
function triplet(
  notes: readonly VocalNote[],
  i: number,
  quarter: (s: number) => number,
  origin: number,
  width: number,
) {
  if (i + 2 >= notes.length) return false
  const beat = Math.round(quarter(notes[i].start) - origin) + origin
  if (beat < -epsilon || (beat - origin) % width > width - 1 + epsilon) return false
  for (let j = 0; j < 3; j++) {
    const n = notes[i + j]
    if (
      Math.abs(quarter(n.start) - beat - j / 3) > 0.06 ||
      Math.abs(quarter(n.end) - beat - (j + 1) / 3) > 0.11
    )
      return false
  }
  return true
}

function alignment({ bpm, meter, downbeat }: VocalGrid, quantize: boolean) {
  const beats = Number(meter[0])
  const unit = meter === '6/8' ? 0.5 : 1
  const width = beats * unit
  const phase = ((downbeat * bpm) / 60) % width
  const anchor = quantize ? snap(phase, 0.25) : phase
  const pickup = anchor < epsilon || width - anchor < epsilon ? 0 : anchor
  return { beats, unit, width, pickup, shift: anchor - phase }
}

export function quantizedOffsetSeconds(grid: VocalGrid) {
  return (alignment(grid, true).shift * 60) / grid.bpm
}

function layout(notes: readonly VocalNote[], duration: number, grid: VocalGrid, quantize: boolean) {
  const { bpm, downbeat, meter, fifths } = grid
  if (!Number.isFinite(bpm) || bpm < 30 || bpm > 200) throw Error(tr('vocalImport.useATempoFrom30To'))
  if (!notes.length || !Number.isFinite(duration) || duration <= 0 || duration > vocalSeconds)
    throw Error(tr('vocalImport.noMelodyToSave'))
  if (!vocalMeters.includes(meter)) throw Error(tr('score.invalidTimeSignatureCheckTheBeats'))
  if (!Number.isInteger(fifths) || Math.abs(fifths) > 7)
    throw Error(tr('score.useAStandardKeySignatureWith'))
  if (!Number.isFinite(downbeat) || downbeat < 0 || downbeat > duration)
    throw Error(tr('vocalImport.invalidGrid'))
  const list = [...notes]
  if (notes.some((n, i) => !validCorrection(list, i, n, duration)))
    throw Error(tr('vocalImport.keepTheStartAndEndWithin'))
  const { beats, unit, width, pickup, shift } = alignment(grid, quantize)
  // Round relative to the actual beat, not relative to the file start. Only the
  // written pickup length is quantized. An exact transcription keeps all times.
  const quarter = (s: number) => (s * bpm) / 60 + shift
  const steps: Step[] = []
  let at = 0
  function append(until: number, midi: number | null, triple = false) {
    let tieIn = false
    while (until > at + epsilon) {
      if (steps.length >= 5000) throw Error(tr('vocalImport.theScoreExceeds5000Events'))
      const index = Math.floor((at - pickup + epsilon) / width)
      const barStart = Math.max(0, pickup + index * width)
      const end = Math.min(until, pickup + (index + 1) * width)
      let length = end - at
      if (quantize && !triple) {
        const exact = values.find((v) => Math.abs(v - length) < epsilon)
        // For an irregular length at a subdivision, tie up to the next beat first.
        const toBeat = Math.floor(at - pickup + epsilon) + 1 + pickup - at
        const limit = toBeat < 1 - epsilon ? Math.min(length, toBeat) : length
        const written = exact ?? values.find((v) => v <= limit + epsilon)
        if (!written) throw Error(tr('vocalImport.keepTheStartAndEndWithin'))
        length = written
      }
      const tieOut = midi !== null && until > at + length + epsilon
      steps.push({
        midi,
        name: midi === null ? '休止' : pitchName(midi, fifths),
        start: at,
        length,
        offset: Math.max(0, at - barStart),
        bar: String(index + 1),
        beats,
        unit,
        fifths,
        tieIn,
        tieOut,
        slur: '',
        ...(triple ? { tuplet: 3 } : {}),
      })
      at += length
      tieIn = tieOut
    }
  }
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i]
    if (!quantize) {
      append(quarter(n.start), null)
      append(quarter(n.end), n.midi)
      continue
    }
    const start = quarter(n.start)
    const whole = Math.round(start - pickup) + pickup
    if (whole >= at - epsilon && triplet(notes, i, quarter, pickup, width)) {
      append(whole, null)
      for (let j = 0; j < 3; j++) append(whole + (j + 1) / 3, notes[i + j].midi, true)
      i += 2
      continue
    }
    const next = notes[i + 1]
    const distance = next ? quarter(next.start) - start : Infinity
    // Use finer subdivisions only where successive attacks would collide.
    let step = 0.25
    while (step > 0.03125 && distance < step * 0.75) step /= 2
    append(snap(start, step), null)
    const limit = next ? snap(quarter(next.start), step) : Infinity
    const end = Math.min(snap(quarter(n.end), step), limit)
    append(Math.max(at + step, end), n.midi)
  }
  const total = quarter(duration)
  append(quantize ? snap(total, 0.25) : total, null)
  return steps
}

export function exactVocalSteps(notes: readonly VocalNote[], duration: number, grid: VocalGrid) {
  return layout(notes, duration, grid, false)
}

export function quantizeVocalSteps(notes: readonly VocalNote[], duration: number, grid: VocalGrid) {
  return layout(notes, duration, grid, true)
}
