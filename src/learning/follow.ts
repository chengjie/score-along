import { atBeat, type Step } from './score'
import type { Item } from './shelf'
import { pitchDistance, vocalShift, type VocalSettings } from './vocalShift'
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
const mean = (v: number[]) => (v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : 0)
export function targets(
  steps: Step[],
  left: number,
  right: number,
  bpm: number,
  vocal: VocalSettings = {},
) {
  const out: Target[] = []
  const shift = vocalShift(vocal.register ?? 'original', vocal.transpose ?? 0)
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
// Match nearby attacks once. Prefer a slightly early correct pitch to a
// transient wrong note, leaving unmatched onsets for the extra-note pass.
export function compare(
  steps: Step[],
  left: number,
  right: number,
  bpm: number,
  tolerance: number,
  sounds: Sound[],
  vocal: VocalSettings = {},
) {
  const goals = targets(steps, left, right, bpm, vocal)
  const free = vocal.register === 'free'
  const unit = 60000 / bpm,
    used = new Set<number>(),
    results = new Map<number, NoteResult>()
  let first = 0
  for (const [k, g] of goals.entries()) {
    const duration = g.end - g.begin
    const window = Math.min(unit * 0.7, Math.max(130, duration * 0.6))
    while (first < sounds.length && sounds[first].begin < g.begin - window) first++
    let hit = -1,
      cost = Infinity
    for (let j = first; j < sounds.length && sounds[j].begin <= g.begin + window; j++) {
      const a = sounds[j]
      const delta = Math.abs(a.begin - g.begin)
      const next = goals[k + 1]
      if (
        next &&
        Math.abs(a.begin - next.begin) < delta &&
        Math.abs(pitchDistance(a.midi, next.midi, free)) <= 0.5
      )
        continue
      const value = delta / window + Math.min(0.8, Math.abs(pitchDistance(a.midi, g.midi, free)) * 0.55)
      if (value < cost) {
        cost = value
        hit = j
      }
    }
    const a = sounds[hit]
    const issues: string[] = []
    let score = 0,
      delay = null,
      cents = null
    if (a) {
      used.add(hit)
      first = hit + 1
      delay = Math.round(a.begin - g.begin)
      const offset = pitchDistance(a.midi, g.midi, free) * 100
      cents = Math.round(offset)
      score = 100
      if (Math.abs(offset) > tolerance + 1e-8) {
        issues.push(Math.abs(offset) > 50 ? '错音' : offset > 0 ? '偏高' : '偏低')
        score -= 65
      }
      if (Math.abs(delay) > Math.min(145, unit * 0.24)) {
        issues.push(delay > 0 ? '拖拍' : '抢拍')
        score -= 25
      }
      if (Math.abs(a.ms - duration) > Math.max(135, duration * 0.28)) {
        issues.push(a.ms < duration ? '时值短' : '时值长')
        score -= 30
      }
    } else issues.push('漏音')
    for (let i = g.index; i <= g.last; i++)
      results.set(i, {
        index: i,
        score: Math.max(0, score),
        issues: [...issues],
        delay,
        cents,
        duration: Math.round(a?.ms ?? 0),
      })
  }
  for (let i = left; i <= right; i++)
    if (!results.has(i))
      results.set(i, { index: i, score: 100, issues: [], delay: null, cents: null, duration: 0 })
  for (let j = 0; j < sounds.length; j++) {
    if (used.has(j)) continue
    const i = Math.max(left, Math.min(right, atBeat(steps, steps[left].start + sounds[j].begin / unit)))
    const r = results.get(i)!
    r.issues.push('多奏')
    r.score = Math.max(0, r.score - (steps[i].midi === null ? 100 : 35))
  }
  const notes = [...results.values()].sort((a, b) => a.index - b.index)
  // Match the unit of scoring to the audible event. A held note that
  // crosses a bar still contributes to each bar, but only once overall.
  // Silence earns no points. An extra attack on a rest is still an error.
  function scoreRange(a: number, b: number) {
    const values: number[] = []
    for (let i = a; i <= b; i++) {
      const note = notes[i - left]
      if (steps[i].midi === null) {
        if (note.issues.includes('多奏')) values.push(0)
      } else if (i > a && steps[i].tieIn && values.length) {
        values[values.length - 1] = Math.min(values[values.length - 1], note.score)
      } else values.push(note.score)
    }
    return values.length ? mean(values) : undefined
  }
  const bars: BarResult[] = []
  for (let i = left; i <= right;) {
    let j = i
    while (j < right && steps[j + 1].offset > 0) j++
    const score = scoreRange(i, j)
    if (score !== undefined) bars.push({ bar: steps[i].bar, left: i, right: j, score })
    i = j + 1
  }
  return { notes, bars, score: scoreRange(left, right) ?? 0 }
}
export class Follower {
  readonly sounds: Sound[] = []
  private active?: Sound
  private last = -Infinity
  private previous: number | null = null
  private next = 0
  private goals: Target[]
  private readonly free: boolean
  position: number | null = null
  observed = 0
  constructor(
    readonly steps: Step[],
    readonly left: number,
    readonly right: number,
    readonly bpm: number,
    readonly a4: number,
    vocal: VocalSettings = {},
  ) {
    this.goals = targets(steps, left, right, bpm, vocal)
    this.free = vocal.register === 'free'
  }
  private peak = -100
  private dip = false
  push(ms: number, hz: number | null, db = -30) {
    if (!Number.isFinite(ms) || ms <= this.last) return
    const dt = ms - this.last
    if (dt <= 120 && this.last >= 0) this.observed += dt
    const midi = hz && Number.isFinite(hz) && hz > 0 ? 69 + 12 * Math.log2(hz / this.a4) : null
    const a = this.active
    if (a && a.ms > 75 && this.peak - db > 14) this.dip = true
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
        this.active = { midi, begin: ms, end: ms, ms: 0 }
        this.peak = db
        this.dip = false
      } else if (a && ms - a.end > 100) this.active = undefined
    } else if (this.previous !== null) {
      const before = a.ms
      a.ms += dt
      a.midi += ((midi - a.midi) * dt) / a.ms
      a.end = ms
      if (before < 65 && a.ms >= 65) {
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
