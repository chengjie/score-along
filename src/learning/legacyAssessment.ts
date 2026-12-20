// Validate legacy backups without loading the retired curriculum in the workspace.
import { variant } from './variants'
import { topics, levels, type Study } from './curriculum'
import type { Exam } from './path'

const int = (x: number, max: number) => Number.isInteger(x) && x >= 0 && x <= max
export function validAssessment(r: Exam | Study) {
  if (r.kind === 'study')
    return (
      int(r.topic, topics.length - 1) &&
      Number.isFinite(r.due) &&
      typeof r.choice === 'string' &&
      int(r.stage, 30) &&
      typeof r.passed === 'boolean'
    )
  return (
    int(r.score, 100) &&
    int(r.level + 1, levels.length) &&
    Array.isArray(r.ids) &&
    Array.isArray(r.picks) &&
    r.ids.length === r.picks.length &&
    r.ids.length === (r.level === -1 ? 8 : 4) &&
    r.ids.every(
      (id, i) =>
        int(id, topics.length - 1) &&
        (r.seed === undefined || int(r.seed, 999999)) &&
        variant(id, r.seed).options.includes(r.picks[i]),
    )
  )
}
