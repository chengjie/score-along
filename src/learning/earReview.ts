import { type EarAnswer, type EarConfig, validEarAnswer, validEarConfig } from './earTraining'

// Each answer updates the same round. Derive scores from the selected answers,
// keeping incomplete rounds separate from the old, single-question ear log.
export type EarReview = {
  kind: 'earReview'
  version: 1
  id: string
  time: number
  config: EarConfig
  source: 'free' | 'daily' | 'weak'
  a4: number
  tone: 'piano' | 'harmonica'
  answers: EarAnswer[]
}

const fields = new Set(['kind', 'version', 'id', 'time', 'config', 'source', 'a4', 'tone', 'answers'])

export function validEarReview(value: unknown): value is EarReview {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const r = value as EarReview
  if (
    r.kind !== 'earReview' ||
    r.version !== 1 ||
    !Object.keys(r).every((key) => fields.has(key)) ||
    typeof r.id !== 'string' ||
    !r.id.length ||
    r.id.length > 128 ||
    !Number.isInteger(r.time) ||
    r.time < 0 ||
    r.time > 253402300799999 ||
    !validEarConfig(r.config) ||
    !['free', 'daily', 'weak'].includes(r.source) ||
    !Number.isFinite(r.a4) ||
    r.a4 < 400 ||
    r.a4 > 480 ||
    (r.tone !== 'piano' && r.tone !== 'harmonica') ||
    !Array.isArray(r.answers) ||
    r.answers.length < 1 ||
    r.answers.length > 10
  )
    return false
  // Array.every would skip holes, which are serialized to null in a backup.
  for (const answer of r.answers) if (!validEarAnswer(r.config, answer)) return false
  return true
}
