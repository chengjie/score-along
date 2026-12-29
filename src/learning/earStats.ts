import type { EarReview } from './earReview'
import type { EarConfig } from './earTraining'

type Count = { total: number; correct: number }
export type EarConfusion = { answer: number; choice: number; count: number }

export function earOverview(reviews: readonly EarReview[]) {
  const days = new Set<string>()
  const first = { total: 0, correct: 0 }
  const practice = { total: 0, correct: 0 }
  for (const review of reviews) {
    days.add(new Date(review.time).toDateString())
    const group = review.source === 'weak' ? practice : first
    group.total += review.answers.length
    for (const { answer, choice } of review.answers) if (answer === choice) group.correct++
  }
  return { days: days.size, total: first.total + practice.total, first, practice }
}

// The shelf supplies newest rounds first, but answers within each round run oldest first.
export function earStats(reviews: readonly EarReview[], config: EarConfig) {
  const breakdown = config.choices.map((answer) => ({ answer, total: 0, correct: 0 }))
  const byAnswer = new Map(breakdown.map((row) => [row.answer, row]))
  const confusion = new Map<string, EarConfusion>()
  let total = 0
  let correct = 0
  let recent = 0
  for (const row of reviews) {
    if (row.source === 'weak' || row.config.mode !== config.mode || row.config.level !== config.level)
      continue
    for (let i = row.answers.length - 1; i >= 0; i--) {
      const { answer, choice } = row.answers[i]
      const target = byAnswer.get(answer)
      if (!target) continue
      total++
      if (answer === choice) correct++
      if (recent === 100) continue
      recent++
      target.total++
      if (answer === choice) target.correct++
      // A previously available distractor still counts as a miss when the learner
      // narrows the range. Only suggest pairs that can be played in the current set.
      else if (byAnswer.has(choice)) {
        const id = answer + '/' + choice
        const pair = confusion.get(id)
        if (pair) pair.count++
        else confusion.set(id, { answer, choice, count: 1 })
      }
    }
  }
  const rate = (row: Count) => row.correct / row.total
  const weak = breakdown
    .filter((r) => r.total && rate(r) < 0.8)
    .sort((a, b) => rate(a) - rate(b) || b.total - a.total)
    .map((r) => r.answer)
  const mastered = breakdown.filter((r) => r.total >= 3 && rate(r) >= 0.8).map((r) => r.answer)
  const pairs = [...confusion.values()].sort((a, b) => b.count - a.count)
  return { total, correct, recent, breakdown, weak, mastered, pairs }
}
