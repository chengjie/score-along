import { Trace } from './learning/trace'
import type { Signal } from './detector'
import { midiToNoteLabel, midiToFrequency } from './utils/noteUtils'

export const label = (midi: number, octave = true) =>
  midiToNoteLabel(midi, { showOctave: octave }).label
export const names = ['Do', 'Do♯', 'Re', 'Re♯', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'La♯', 'Si']
export const reference = (midi: number, a4: number) => midiToFrequency(midi, a4)
export const holes = Array.from({ length: 12 }, (_, i) => i + 1)
export type Reed = { hole: number; draw: boolean; slide: boolean }
export function harp({ hole, draw, slide }: Reed, topD = false) {
  if (hole === 12 && draw && slide && topD) return 98
  const offset = hole - 1
  const pattern = draw ? [2, 5, 9, 11] : [0, 4, 7, 12]
  return 60 + Math.floor(offset / 4) * 12 + pattern[offset % 4] + Number(slide)
}
export function fingerings(midi: number, topD: boolean): Reed[] {
  return holes
    .flatMap((hole) =>
      [false, true].flatMap((slide) => [false, true].map((draw) => ({ hole, draw, slide }))),
    )
    .filter((r) => harp(r, topD) === midi)
}
// Start the middle register on hole 5. Keep unisons available to the player
// and to phrase routing (locks, habits and shorter movements still win).
export function scoreFingerings(midi: number, topD: boolean): Reed[] {
  const positions = fingerings(midi, topD)
  if (midi === 72 || midi === 73) positions.sort((a, b) => Number(b.hole === 5) - Number(a.hole === 5))
  return positions
}
export const reedText = (r: Reed) =>
  r.hole + ' 孔 · ' + (r.draw ? '吸气' : '吹气') + ' · ' + (r.slide ? '按下' : '松开') + '推键'

export function pitchError(hz: number, goal: number, octaves = false) {
  const cents = 1200 * Math.log2(hz / goal)
  return octaves ? cents - 1200 * Math.round(cents / 1200) : cents
}
// A detector gap is not a held note. Never count suspended or background frames.
export class Hold {
  readonly trace = new Trace()
  elapsed = 0
  good = 0
  voiced = 0
  private weightedCents = 0
  private lastCents: number | null = null
  get meanCents() {
    return this.voiced ? Math.round(this.weightedCents / this.voiced) : 0
  }
  private last: number | null = null
  private wasGood = false
  constructor(
    readonly goal: number,
    readonly tolerance: number,
    readonly duration = 3000,
    readonly octaves = false,
  ) {}
  push(time: number, hz: number | null, signal: Signal = hz === null ? 'quiet' : 'voiced') {
    if (!Number.isFinite(time) || this.done || (this.last !== null && time <= this.last)) return
    if (signal === 'reference') {
      this.trace.gap(this.elapsed)
      this.last = null
      return
    }
    const cents =
      hz !== null && Number.isFinite(hz) && hz > 0 ? pitchError(hz, this.goal, this.octaves) : null
    const good = cents !== null && Math.abs(cents) <= this.tolerance + 1e-9
    if (this.last !== null) {
      const dt = Math.min(time - this.last, this.duration - this.elapsed)
      if (dt > 0 && time - this.last <= 120) {
        this.trace.add(this.elapsed, this.elapsed + dt, this.lastCents, cents, signal)
        this.elapsed += dt
        if (this.lastCents !== null && cents !== null) {
          this.voiced += dt
          this.weightedCents += (dt * (this.lastCents + cents)) / 2
        }
        if (this.wasGood && good) this.good += dt
      } else this.trace.gap(this.elapsed)
    }
    this.lastCents = cents
    this.wasGood = good
    this.last = time
  }
  get score() {
    return Math.floor((100 * this.good) / this.duration + 1e-9)
  }
  get done() {
    return this.elapsed >= this.duration
  }
}
