import { trained, configOf } from './harpTraining'
import { isDrill, key } from './harpDrills'
import { meetsLearnSuccessRate, resolveStatus } from './skillTree'
import { advanceReview, enqueueReview, dueReviews } from './skillReview'
import type { SkillProgress, SkillReviewEntry } from './types'

import { lessons } from './lessons'
import { taskKey, type Attempt } from './session'
export type { Attempt } from './session'
export type Progress = ReturnType<typeof progress>

export const reviewKey = (row: Attempt) =>
  trained(row)
    ? [
        row.skill,
        configOf(row).start,
        row.answer.variant,
        row.answer.bpm,
        Number(row.topD),
        row.answer.voicedMs === null ? 'manual' : 'mic',
      ].join(':')
    : isDrill(row)
      ? key(row)
      : row.kind === 'exercise'
        ? row.skill + ':' + row.target
        : taskKey(row)
export function progress(log: Attempt[], now: number) {
  let reviews: Record<string, SkillReviewEntry> = {}
  const stats: Record<string, SkillProgress> = {}
  for (const a of [...log].reverse()) {
    const key = reviewKey(a)
    const p = (stats[key] ??= { status: 'in-progress', reps: 0, attempts: 0, successes: 0 })
    p.attempts++
    p.reps++
    p.successes += Number(a.passed)
    if (!a.passed) continue
    const learned = a.kind !== 'choice' ? meetsLearnSuccessRate(p) : lessons.some((l) => l.id === key)
    if (learned || p.status === 'learned') {
      p.status = 'learned'
      const iso = new Date(a.time).toISOString()
      if (!reviews[key]) reviews = enqueueReview(reviews, key, iso)
      else if (Date.parse(reviews[key].dueAt) <= a.time) reviews = advanceReview(reviews, key, iso)
    }
  }
  return {
    stats,
    status: resolveStatus(lessons, stats),
    due: dueReviews(reviews, new Date(now).toISOString()),
    reviews,
  }
}
// v0.1 preview rows and rows written by a still-open v0.1 desktop window have no context.
export function normalize(a: Attempt): Attempt {
  if (a.scoringVersion) return a
  const choice = lessons.some((l) => l.id === a.skill)
  return {
    ...a,
    sessionId: null,
    instrument: choice ? 'harmonica' : 'general',
    kind: choice ? 'choice' : 'hold',
    scoringVersion: 0,
    a4: null,
    tolerance: null,
    topD: null,
    reed: null,
    answer: null,
  }
}
