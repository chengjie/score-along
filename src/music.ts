import { tr } from './i18n'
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
// Build the two physical layouts once, in the original hole/slide/draw order.
// Duplicate pitches must retain every reed for locks and phrase routing.
function indexReeds(topD: boolean) {
  const byPitch = new Map<number, Reed[]>()
  for (const hole of holes) {
    for (const slide of [false, true]) {
      for (const draw of [false, true]) {
        const reed = { hole, draw, slide }
        const midi = harp(reed, topD)
        const positions = byPitch.get(midi)
        if (positions) positions.push(reed)
        else byPitch.set(midi, [reed])
      }
    }
  }
  return byPitch
}
const standardReeds = indexReeds(false)
const topDReeds = indexReeds(true)
export function hasFingering(midi: number, topD: boolean) {
  return (topD ? topDReeds : standardReeds).has(midi)
}
export function fingerings(midi: number, topD: boolean): Reed[] {
  // Public callers can reorder or edit their choices without changing the index.
  return (topD ? topDReeds : standardReeds).get(midi)?.map((reed) => ({ ...reed })) ?? []
}
// Start the middle register on hole 5. Keep unisons available to the player
// and to phrase routing (locks, habits and shorter movements still win).
export function scoreFingerings(midi: number, topD: boolean): Reed[] {
  const positions = fingerings(midi, topD)
  if (midi === 72 || midi === 73) positions.sort((a, b) => Number(b.hole === 5) - Number(a.hole === 5))
  return positions
}
export const reedText = (r: Reed) =>
  tr('staffView.fingering', {
    hole: r.hole,
    breath: r.draw ? tr('common.draw') : tr('common.blow'),
    slide: r.slide ? tr('staffView.slideIn') : tr('staffView.slideOut'),
  })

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
