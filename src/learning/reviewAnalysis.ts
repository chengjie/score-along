import { tr } from '../i18n'
import { assessTake } from './critique'
import type { NoteResult } from './follow'
import type { PracticeReview } from './practiceReview'
import type { Step } from './score'
import { noteAdvice, scoreBreakdown } from './scoreFeedback'
import { sameVocalSettings } from './vocalShift'

export function harmonicaDifference(a = 0, b = 0) {
  if (a === b) return ''
  return (a - b) % 12
    ? tr('reviewAnalysis.harmonicaTransposition')
    : tr('reviewAnalysis.harmonicaRegister')
}

export function mismatch(a: PracticeReview, b: PracticeReview): string {
  if (a.sheet !== b.sheet) return tr('reviewAnalysis.differentScores')
  if (a.version !== b.version) return tr('reviewAnalysis.differentEditionsOrParts')
  if (a.instrument !== b.instrument) return tr('reviewAnalysis.differentInstruments')
  if (a.left !== b.left || a.right !== b.right) return tr('reviewAnalysis.differentSelections')
  if (a.bpm !== b.bpm) return tr('reviewAnalysis.differentTempos')
  if (a.mode !== b.mode) return tr('reviewAnalysis.differentScoringModes')
  if (a.a4 !== b.a4) return tr('reviewAnalysis.differentReferencePitches')
  if (a.tolerance !== b.tolerance) return tr('reviewAnalysis.differentPitchTolerances')
  if (a.instrument === 'voice' && !sameVocalSettings(a, b))
    return tr('reviewAnalysis.differentVocalRangesOrTranspositions')
  if (a.instrument === 'harmonica') {
    const difference = harmonicaDifference(a.harmonicaShift, b.harmonicaShift)
    if (difference) return difference + tr('reviewAnalysis.differs')
    if (a.topD !== b.topD) return tr('reviewAnalysis.differentLastHoleSettings')
  }
  return ''
}

// Reapply the same signal and alignment checks as the live score report.
// Callers supply the steps of the matching sheet version.
export function reliable(steps: Step[], row: PracticeReview): boolean {
  return (
    row.left >= 0 &&
    row.right < steps.length &&
    row.notes[0]?.index === row.left &&
    row.notes.at(-1)?.index === row.right &&
    // The archive can check measurement fields but needs this score version
    // to distinguish a missing attack from an intentional silent placeholder.
    row.notes.every((n) => {
      const rest = steps[n.index]?.midi === null
      const missed = n.issues.includes('漏音')
      return rest ? n.cents === null && !missed : missed === (n.cents === null)
    }) &&
    assessTake(steps, row.notes, row)?.status === 'ready'
  )
}

// A tie copies pitch/timing issues to its continuations. Extra attacks still
// belong to the written position that heard them, even in silence.
function issuesAt(steps: Step[], left: number, note: NoteResult) {
  if (!note.issues.length) return []
  const step = steps[note.index]
  return step.midi === null || (note.index > left && step.tieIn)
    ? note.issues.filter((issue) => issue === '多奏')
    : [...note.issues].sort()
}

export function compareReviews(steps: Step[], previous: PracticeReview, current: PracticeReview) {
  if (
    previous.id === current.id ||
    mismatch(previous, current) ||
    !reliable(steps, previous) ||
    !reliable(steps, current)
  )
    return
  const changes: { index: number; before: string[]; after: string[] }[] = []
  for (const [i, note] of previous.notes.entries()) {
    if (!note.issues.length && !current.notes[i].issues.length) continue
    const before = issuesAt(steps, previous.left, note)
    const after = issuesAt(steps, current.left, current.notes[i])
    if (before.length !== after.length || before.some((issue, j) => issue !== after[j]))
      changes.push({ index: note.index, before, after })
  }
  return {
    before: scoreBreakdown(steps, previous.notes),
    after: scoreBreakdown(steps, current.notes),
    delta: current.score - previous.score,
    changes,
  }
}

export type WeakSpot = {
  index: number
  issue: string
  hits: number
  total: number
  days: number
  last: number
  observations: { time: number; hit: boolean }[]
  resolved: boolean
  advice: string
}

function recentReviews(steps: Step[], rows: PracticeReview[], now: number) {
  // Use local calendar dates, including today, across daylight saving changes.
  const start = new Date(now)
  start.setDate(start.getDate() - 29)
  start.setHours(0, 0, 0, 0)
  const candidates = rows
    .filter((r) => r.time >= start.getTime() && r.time <= now && !mismatch(rows[0], r))
    .sort((a, b) => b.time - a.time)
  const cohort: PracticeReview[] = []
  const seen = new Set<string>()
  for (const r of candidates) {
    if (seen.has(r.id) || !reliable(steps, r)) continue
    seen.add(r.id)
    cohort.push(r)
    if (cohort.length === 10) break
  }
  return cohort
}

// Missing an attack cannot prove better intonation. A change from late to
// early is not a reliable recovery in that dimension either.
function corrected(note: NoteResult, issue: string) {
  if (note.issues.includes('漏音')) return false
  if (issue === '多奏') return !note.issues.includes('多奏')
  if (note.cents === null || note.delay === null || note.duration <= 0) return false
  if (issue === '漏音') return true
  if (issue === '抢拍' || issue === '拖拍')
    return !note.issues.some((i) => i === '抢拍' || i === '拖拍')
  if (issue === '时值短' || issue === '时值长')
    return !note.issues.some((i) => i === '时值短' || i === '时值长')
  return !note.issues.some((i) => i === '错音' || i === '偏低' || i === '偏高')
}

export function weakSpots(steps: Step[], rows: PracticeReview[], now: number) {
  const cohort = recentReviews(steps, rows, now)
  const total = cohort.length
  const dates = new Map(cohort.map((r) => [r, new Date(r.time).toDateString()]))
  const days = new Set(dates.values()).size
  const spots: WeakSpot[] = []
  if (total < 3 || days < 2) return { total, days, spots }
  const left = cohort[0].left
  const counts = new Map<string, PracticeReview[]>()
  for (const [i, { index }] of cohort[0].notes.entries()) {
    if (counts.size) counts.clear()
    for (const row of cohort) {
      const note = row.notes[i]
      if (!note.issues.length) continue
      // Multiple extras at the same index in one take are one observation.
      for (const issue of issuesAt(steps, left, note)) {
        const hits = counts.get(issue)
        if (!hits) counts.set(issue, [row])
        else if (hits.at(-1) !== row) hits.push(row)
      }
    }
    for (const [issue, hits] of counts) {
      if (hits.length < 3 || 2 * hits.length < total) continue
      const hitDays = new Set(hits.map((r) => dates.get(r))).size
      if (hitDays < 2) continue
      const resolved = corrected(cohort[0].notes[i], issue) && corrected(cohort[1].notes[i], issue)
      spots.push({
        index,
        issue,
        hits: hits.length,
        total,
        days: hitDays,
        last: hits[0].time,
        observations: cohort.map((r) => ({ time: r.time, hit: hits.includes(r) })).reverse(),
        resolved,
        advice: resolved
          ? tr('reviewAnalysis.youMetThisGoalOnBoth')
          : noteAdvice({ ...hits[0].notes[i], issues: [issue] }),
      })
    }
  }
  spots.sort(
    (a, b) =>
      Number(a.resolved) - Number(b.resolved) ||
      b.hits - a.hits ||
      b.last - a.last ||
      a.index - b.index,
  )
  return { total, days, spots }
}
