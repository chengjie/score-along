import { atBeat, type Step } from './score'
import type { Item } from './shelf'
import { pitchDistance, vocalShift, type VocalSettings } from './vocalShift'
import { soundingName } from './notation'
import { label } from '../music'

// This is a property of the take, not the written score or the detected pitch.
// Older harmonica takes used the exact written MIDI (no octave shift).
export type ScoringPitch = VocalSettings & { harmonicaShift?: number }
export function targetShift(pitch: ScoringPitch) {
  return pitch.harmonicaShift ?? vocalShift(pitch.register ?? 'original', pitch.transpose ?? 0)
}
export function targetName(step: Step, pitch: ScoringPitch) {
  const shift = targetShift(pitch)
  if (step.midi === null || (!shift && pitch.register !== 'free')) return step.name
  if (pitch.harmonicaShift) return soundingName(step.midi, step.name, shift, step.fifths)
  return label(step.midi + shift, pitch.register !== 'free')
}

export type Sound = { begin: number; end: number; midi: number; ms: number }
export type NoteResult = {
  index: number
  score: number
  issues: string[]
  delay: number | null
  cents: number | null
  duration: number
}
export type BarResult = { bar: string; score: number; left: number; right: number }
export type PerformanceRow = Item &
  VocalSettings & {
    mode?: string
    kind: 'performance'
    sheet: string
    name: string
    instrument: string
    bpm: number
    left: number
    right: number
    a4: number
    tolerance: number
    score: number
    duration: number
    bars: BarResult[]
    notes: NoteResult[]
  }
type Target = { begin: number; end: number; midi: number; index: number; last: number }
export function targets(
  steps: Step[],
  left: number,
  right: number,
  bpm: number,
  pitch: ScoringPitch = {},
) {
  const out: Target[] = []
  const shift = targetShift(pitch)
  for (let i = left; i <= right; i++) {
    const s = steps[i]
    if (s.midi === null) continue
    const begin = ((s.start - steps[left].start) * 60000) / bpm,
      end = begin + (s.length * 60000) / bpm
    if (i > left && s.tieIn && out.length) {
      const prior = out[out.length - 1]
      prior.end = end
      prior.last = i
    } else out.push({ index: i, last: i, midi: s.midi + shift, begin, end })
  }
  return out
}
type Match = { goal: number; sound: number; total: number; previous?: Match }
function better(a?: Match, b?: Match) {
  return !a || (b && b.total > a.total) ? b : a
}

// Fast notes can share several eligible attacks. Choose the best ordered
// sequence before grading, so one missed note cannot steal the next onset.
function matchAttacks(goals: Target[], sounds: Sound[], unit: number, free: boolean) {
  const ending = new Array<Match | undefined>(sounds.length)
  const maxWindow = unit * 0.7
  let first = 0,
    earlier: Match | undefined
  for (const [k, g] of goals.entries()) {
    const window = Math.min(maxWindow, Math.max(130, (g.end - g.begin) * 0.6))
    // Only scan the overlapping time band, even for a whole score.
    while (first < sounds.length && sounds[first].begin < g.begin - maxWindow)
      earlier = better(earlier, ending[first++])
    let prefix = earlier
    for (let j = first; j < sounds.length && sounds[j].begin <= g.begin + window; j++) {
      const a = sounds[j]
      const prior = ending[j]
      const delta = Math.abs(a.begin - g.begin)
      if (delta <= window) {
        // Pairing avoids both a missing note and a surplus attack. Compare
        // timing on the same beat scale so a long note has no advantage
        // over a shorter neighbour merely because its window is wider.
        const distance = Math.abs(pitchDistance(a.midi, g.midi, free))
        const total = (prefix?.total ?? 0) + 2 - delta / maxWindow - Math.min(0.8, distance * 0.55)
        if (!prior || total > prior.total) ending[j] = { goal: k, sound: j, total, previous: prefix }
      }
      // Only earlier goals and earlier sounds may precede the next pair.
      prefix = better(prefix, prior)
    }
  }
  // Both lists have dense, zero-based indices. Record both directions while
  // backtracking so extra attacks can be identified by their sound index.
  const hits = new Int32Array(goals.length).fill(-1)
  const used = new Uint8Array(sounds.length)
  for (let link = ending.reduce(better, earlier); link; link = link.previous) {
    hits[link.goal] = link.sound
    used[link.sound] = 1
  }
  return { hits, used }
}

export function onsetToleranceMs(bpm: number) {
  return Math.min(145, (60000 / bpm) * 0.24)
}

export function compare(
  steps: Step[],
  left: number,
  right: number,
  bpm: number,
  tolerance: number,
  sounds: Sound[],
  pitch: ScoringPitch = {},
) {
  const goals = targets(steps, left, right, bpm, pitch)
  const free = pitch.register === 'free'
  const unit = 60000 / bpm
  const onsetLimit = onsetToleranceMs(bpm)
  const { hits, used } = matchAttacks(goals, sounds, unit, free)
  // Each written position has exactly one result, including rests and ties.
  const notes = new Array<NoteResult>(Math.max(0, right - left + 1))
  // Keep the actual sample-clock boundaries for this take. The graded
  // duration excludes gaps and cannot be used to reconstruct the release.
  const matched = new Map<number, Sound>()
  for (const [k, g] of goals.entries()) {
    const duration = g.end - g.begin
    const a = sounds[hits[k]]
    const issues: string[] = []
    let score = 0,
      delay = null,
      cents = null
    if (a) {
      delay = Math.round(a.begin - g.begin)
      const offset = pitchDistance(a.midi, g.midi, free) * 100
      cents = Math.round(offset)
      score = 100
      if (Math.abs(offset) > tolerance + 1e-8) {
        issues.push(Math.abs(offset) > 50 ? '错音' : offset > 0 ? '偏高' : '偏低')
        score -= 65
      }
      if (Math.abs(delay) > onsetLimit) {
        issues.push(delay > 0 ? '拖拍' : '抢拍')
        score -= 25
      }
      if (Math.abs(a.ms - duration) > Math.max(135, duration * 0.28)) {
        issues.push(a.ms < duration ? '时值短' : '时值长')
        score -= 30
      }
    } else issues.push('漏音')
    for (let i = g.index; i <= g.last; i++) {
      if (a) matched.set(i, a)
      notes[i - left] = {
        index: i,
        score: Math.max(0, score),
        issues: i === g.index ? issues : [...issues],
        delay,
        cents,
        duration: Math.round(a?.ms ?? 0),
      }
    }
  }
  for (let i = left; i <= right; i++)
    notes[i - left] ??= { index: i, score: 100, issues: [], delay: null, cents: null, duration: 0 }
  for (let j = 0; j < sounds.length; j++) {
    if (used[j]) continue
    const i = Math.max(left, Math.min(right, atBeat(steps, steps[left].start + sounds[j].begin / unit)))
    const r = notes[i - left]
    r.issues.push('多奏')
    r.score = Math.max(0, r.score - (steps[i].midi === null ? 100 : 35))
  }
  // Match the unit of scoring to the audible event. A held note that
  // crosses a bar still contributes to each bar, but only once overall.
  // Silence earns no points. An extra attack on a rest is still an error.
  function scoreRange(a: number, b: number) {
    // Keep one contribution pending until the entire tie has been graded.
    let sum = 0,
      count = 0,
      pending = 0
    for (let i = a; i <= b; i++) {
      const note = notes[i - left]
      const rest = steps[i].midi === null
      if (rest && !note.issues.includes('多奏')) continue
      if (!rest && steps[i].tieIn && count) {
        pending = Math.min(pending, note.score)
        continue
      }
      sum += pending
      pending = rest ? 0 : note.score
      count++
    }
    return count ? Math.round((sum + pending) / count) : undefined
  }
  const bars: BarResult[] = []
  for (let i = left; i <= right;) {
    let j = i
    while (j < right && steps[j + 1].offset > 0) j++
    const score = scoreRange(i, j)
    if (score !== undefined) bars.push({ bar: steps[i].bar, left: i, right: j, score })
    i = j + 1
  }
  return { notes, bars, score: scoreRange(left, right) ?? 0, matched }
}
const shortNoteMs = 180
const normalConfirmationMs = 65
export function hasShortNotes(goals: Target[]) {
  return goals.some((g) => g.end - g.begin < shortNoteMs)
}

export class Follower {
  readonly sounds: Sound[] = []
  private active?: Sound
  private beforeJump?: Sound
  private last = -Infinity
  private previous: number | null = null
  private next = 0
  private goals: Target[]
  private near = 0
  private minimumSoundMs = normalConfirmationMs
  private readonly free: boolean
  position: number | null = null
  observed = 0
  constructor(
    readonly steps: Step[],
    readonly left: number,
    readonly right: number,
    readonly bpm: number,
    readonly a4: number,
    pitch: ScoringPitch = {},
  ) {
    this.goals = targets(steps, left, right, bpm, pitch)
    this.free = pitch.register === 'free'
  }
  // Only shorten confirmation close to a written short attack. In a mixed
  // passage retain full protection against brief jumps inside longer notes.
  private confirmationMs(ms: number) {
    while (
      this.near + 1 < this.goals.length &&
      (this.goals[this.near].begin + this.goals[this.near + 1].begin) / 2 <= ms
    )
      this.near++
    const goal = this.goals[this.near]
    if (!goal) return normalConfirmationMs
    const duration = goal.end - goal.begin
    if (duration >= shortNoteMs || Math.abs(ms - goal.begin) > duration / 2) return normalConfirmationMs
    return Math.max(36, Math.min(normalConfirmationMs, duration * 0.4))
  }
  private peak = -100
  private dip = false
  push(ms: number, hz: number | null, db = -30) {
    if (!Number.isFinite(ms) || ms <= this.last) return
    const dt = ms - this.last
    if (dt <= 120 && this.last >= 0) this.observed += dt
    const midi = hz && Number.isFinite(hz) && hz > 0 ? 69 + 12 * Math.log2(hz / this.a4) : null
    const a = this.active
    const confirmed = a && this.sounds.at(-1) === a
    // A pitch transition can produce unclear frames on either side. Keep
    // the preceding sound across those frames, but never across a dip.
    if (this.beforeJump && (ms - this.beforeJump.end > 100 || this.peak - db > 14))
      this.beforeJump = undefined
    if (confirmed && (a.ms > 75 || this.minimumSoundMs < normalConfirmationMs) && this.peak - db > 14)
      this.dip = true
    const attack = this.dip && db > this.peak - 6
    this.peak = Math.max(db, this.peak - 0.18)
    if (
      attack ||
      midi === null ||
      dt > 120 ||
      !a ||
      ms - a.end > 100 ||
      Math.abs(a.midi - midi) > 0.65
    ) {
      if (midi !== null) {
        // If an unconfirmed pitch jump immediately returns to the held
        // note, resume it without counting the intervening frames as sound.
        const held = this.beforeJump
        if (held && Math.abs(held.midi - midi) <= 0.65) {
          this.beforeJump = undefined
          this.active = held
          held.end = ms
        } else {
          if (confirmed && !this.dip) this.beforeJump = a
          this.minimumSoundMs = this.confirmationMs(ms)
          this.active = { midi, begin: ms, end: ms, ms: 0 }
        }
        this.peak = db
        this.dip = false
      } else if (a && ms - a.end > 100) this.active = undefined
    } else if (this.previous !== null) {
      a.ms += dt
      a.midi += ((midi - a.midi) * dt) / a.ms
      a.end = ms
      if (!confirmed && a.ms >= this.minimumSoundMs) {
        this.beforeJump = undefined
        this.sounds.push(a)
        let closest = Infinity,
          match = -1
        while (this.next < this.goals.length && this.goals[this.next].end < ms - 900) this.next++
        for (let j = this.next; j < Math.min(this.next + 5, this.goals.length); j++) {
          const goal = this.goals[j]
          const distance = Math.abs(goal.begin - a.begin)
          if (
            Math.abs(pitchDistance(midi, goal.midi, this.free)) < 0.55 &&
            distance < closest &&
            distance <= 900
          ) {
            match = j
            closest = distance
          }
        }
        if (match >= 0) {
          this.position = this.goals[match].index
          this.next = match + 1
        }
      }
    }
    this.previous = midi
    this.last = ms
  }
}
