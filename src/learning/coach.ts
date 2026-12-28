import type { Step } from './score'
import { targets, type PerformanceRow, type ScoringPitch } from './follow'
import { pitchDistance, sameVocalSettings } from './vocalShift'
export class WaitCoach {
  goals: ReturnType<typeof targets>
  at = 0
  errors = 0
  private counted = false
  private last = -Infinity
  private hold = 0
  private release: number | null = null
  private readonly free: boolean
  private matching = false
  constructor(
    steps: Step[],
    left: number,
    right: number,
    private tolerance: number,
    pitch: ScoringPitch = {},
  ) {
    this.goals = targets(steps, left, right, 60, pitch)
    this.free = pitch.register === 'free'
  }
  get current() {
    return this.goals[this.at]
  }
  push(t: number, midi: number | null) {
    const goal = this.current
    if (!goal || t <= this.last) return
    const dt = t - this.last
    this.last = t
    const good =
      midi !== null &&
      Math.abs(pitchDistance(midi, goal.midi, this.free)) * 100 <= this.tolerance + 1e-8
    // An actual octave leap starts a new note in free mode. Merely holding
    // the same sound cannot pass a second, octave-equivalent target.
    if (this.free && this.release !== null && midi !== null && Math.abs(this.release - midi) > 6)
      this.release = null
    if (!good || dt > 120 || this.release !== null) {
      this.hold = 0
      if (!good) this.release = null
      if (midi !== null && !good && !this.counted) {
        this.errors++
        this.counted = true
      }
      this.matching = good
      return
    }
    if (this.matching) this.hold += dt
    this.matching = true
    if (this.hold >= 120) {
      this.at++
      this.release =
        this.current && pitchDistance(goal.midi, this.current.midi, this.free) === 0 ? midi : null
      this.hold = 0
      this.matching = false
      this.counted = false
    }
  }
}

export function practiceTempo(value: number, fallback = 80) {
  return Number.isFinite(value) ? Math.min(200, Math.max(30, Math.round(value))) : fallback
}

export function rampStart(goal: number) {
  return practiceTempo(practiceTempo(goal) * 0.6)
}

type ScoringContext = ScoringPitch &
  Pick<PerformanceRow, 'sheet' | 'instrument' | 'left' | 'right' | 'bpm' | 'a4' | 'tolerance'>

export function sameScoringContext(a: ScoringContext, b: ScoringContext) {
  return (
    a.sheet === b.sheet &&
    a.instrument === b.instrument &&
    (a.instrument !== 'voice' || sameVocalSettings(a, b)) &&
    (a.instrument !== 'harmonica' || (a.harmonicaShift ?? 0) === (b.harmonicaShift ?? 0)) &&
    a.left === b.left &&
    a.right === b.right &&
    a.bpm === b.bpm &&
    a.a4 === b.a4 &&
    a.tolerance === b.tolerance
  )
}

function passed(score: number) {
  return Number.isFinite(score) && score >= 85 && score <= 100
}

// The live reader only needs a counter, never prior performances.
export function rampStep(previous: number, score: number, bpm: number, goal: number) {
  const streak = passed(score) ? Math.min(3, previous + 1) : 0
  return {
    streak,
    next: streak === 3 && bpm < Math.min(200, goal) ? Math.min(goal, bpm + 5, 200) : bpm,
    complete: streak === 3 && bpm === goal,
  }
}
