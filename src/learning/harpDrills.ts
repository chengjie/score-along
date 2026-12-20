// One question is self-contained so the same prompt survives a tuning change.
import { fingerings, harp, holes, label, reedText, type Reed } from '../music'
import type { Attempt, Settings } from './session'

export const roundStorageKey = 'studio.harp.round.v1'
export const drillNames = {
  'harp-hold': '实吹单音',
  'harp-note': '看孔认音',
  'harp-find': '看音找孔',
  'harp-find-in': '看音找孔 · 按键',
  'harp-find-out': '看音找孔 · 松键',
  'harp-slide': '推键训练',
}
export type Drill = keyof typeof drillNames
export type Question = Settings & { skill: Drill; reed: Reed; target: number }
export type DrillRound = { id: string; questions: Question[]; index: number; ended: boolean }
export type DrillRecord = Attempt &
  Question & { kind: 'drill'; answer: { type: 'choice'; index: number; text: string } }
export const isFind = (skill: Drill) => skill.startsWith('harp-find')
export const isDrill = (r: Attempt): r is DrillRecord =>
  r.kind === 'drill' &&
  r.skill !== 'harp-hold' &&
  Object.hasOwn(drillNames, r.skill) &&
  !!r.reed &&
  r.answer?.type === 'choice'
export const actions = ['吹气', '吸气', '按键吹', '按键吸']

// Stable 0–47 IDs, row-major in the heatmap. These are action IDs, not pitches.
export function position(i: number): Reed {
  return { hole: (i % 12) + 1, draw: i % 24 >= 12, slide: i >= 24 }
}
export function cell(r: Reed) {
  return r.hole - 1 + 12 * Number(r.draw) + 24 * Number(r.slide)
}
export function prompt(settings: Settings, skill: Drill, reed: Reed): Question {
  const { a4, tolerance, topD } = settings
  return { skill, a4, tolerance, topD, reed: { ...reed }, target: harp(reed, topD) }
}
export function key(q: Question) {
  return [q.skill, q.topD ? 'D7' : 'C7', isFind(q.skill) ? q.target : cell(q.reed)].join(':')
}
export function acceptsSlide(skill: Drill, slide: boolean) {
  return skill === 'harp-find-in' ? slide : skill === 'harp-find-out' ? !slide : true
}
export function rule(skill: Drill) {
  return skill === 'harp-find-in'
    ? '必须按下推键'
    : skill === 'harp-find-out'
      ? '必须松开推键'
      : '任意同音指法均可'
}
export function pool(skill: Drill, range: number[], settings: Settings) {
  const seen = new Set<string>()
  const items: Question[] = []
  for (let i = 0; i < 48; i++) {
    const r = position(i)
    if (!range.includes(r.hole) || !acceptsSlide(skill, r.slide)) continue
    const q = prompt(settings, skill, r)
    if (seen.has(key(q))) continue
    seen.add(key(q))
    items.push(q)
  }
  return items
}

export function sample(questions: Question[], count: number, random = Math.random) {
  if (!questions.length) return []
  const result: Question[] = []
  while (result.length < count) {
    const cycle = questions.slice()
    for (let i = cycle.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[cycle[i], cycle[j]] = [cycle[j]!, cycle[i]!]
    }
    if (cycle.length > 1 && result.length && key(result[result.length - 1]!) === key(cycle[0]!)) {
      ;[cycle[0], cycle[1]] = [cycle[1]!, cycle[0]!]
    }
    result.push(...cycle.slice(0, count - result.length))
  }
  return result
}

// Keep the same distractors on retry. Include the other slide position and breath.
export function choices(q: Question) {
  const { reed: r, target: m, topD } = q
  const set = new Set([m, harp({ ...r, slide: !r.slide }, topD), harp({ ...r, draw: !r.draw }, topD)])
  for (const d of [2, -2, 1, -1, 3, -3]) {
    if (set.size === 4) break
    if (fingerings(m + d, topD).length) set.add(m + d)
  }
  const values = [...set]
  let seed = (cell(r) + 1) * 1759 + m
  for (let i = values.length - 1; i > 0; i--) {
    seed = (seed * 16807) % 2147483647
    const j = seed % (i + 1)
    ;[values[i], values[j]] = [values[j]!, values[i]!]
  }
  return values
}
export function grade(q: Question, index: number) {
  if (q.skill === 'harp-hold' || !Number.isInteger(index)) throw Error('Invalid answer')
  if (q.skill === 'harp-note') {
    if (!choices(q).includes(index)) throw Error('Invalid note')
    return { passed: index === q.target, text: label(index) }
  }
  if (q.skill === 'harp-slide') {
    if (index !== 0 && index !== 1) throw Error('Invalid slide')
    return { passed: index === Number(q.reed.slide), text: index ? '按下推键' : '松开推键' }
  }
  if (index < 0 || index >= 48) throw Error('Invalid position')
  const chosen = position(index)
  return {
    passed: harp(chosen, q.topD) === q.target && acceptsSlide(q.skill, chosen.slide),
    text: reedText(chosen),
  }
}
export function questionText(q: Question) {
  if (isFind(q.skill)) return label(q.target) + ' · ' + rule(q.skill)
  if (q.skill === 'harp-slide')
    return q.reed.hole + ' 孔' + (q.reed.draw ? '吸气' : '吹气') + ' · ' + label(q.target)
  return reedText(q.reed)
}
export function answerText(q: Question) {
  if (q.skill === 'harp-note') return label(q.target)
  if (q.skill === 'harp-slide') return q.reed.slide ? '按下推键' : '松开推键'
  return fingerings(q.target, q.topD)
    .filter((r) => acceptsSlide(q.skill, r.slide))
    .map(reedText)
    .join(' / ')
}
export function newRound(questions: Question[]): DrillRound {
  if (!questions.length) throw Error('Empty round')
  return {
    id: crypto.randomUUID(),
    questions: questions.map((q) => prompt(q, q.skill, q.reed)),
    index: 0,
    ended: false,
  }
}
export const rowId = (round: DrillRound, i: number) => round.id + '-' + i
export function attempt(round: DrillRound, index: number): DrillRecord {
  const q = round.questions[round.index]
  if (!q || round.ended) throw Error('Inactive round')
  const { passed, text } = grade(q, index)
  return {
    ...q,
    id: rowId(round, round.index),
    time: Date.now(),
    sessionId: round.id,
    kind: 'drill',
    instrument: 'harmonica',
    duration: 0,
    scoringVersion: 1,
    passed,
    score: passed ? 100 : 0,
    answer: { type: 'choice', index, text },
  }
}
export function restoreRound(raw: string | null): DrillRound | null {
  try {
    if (!raw) return null
    const r: DrillRound = JSON.parse(raw)
    if (
      typeof r.id !== 'string' ||
      !r.id ||
      r.id.length > 60 ||
      typeof r.ended !== 'boolean' ||
      !Array.isArray(r.questions) ||
      !Number.isInteger(r.index) ||
      r.index < 0 ||
      r.index >= r.questions.length ||
      r.questions.length > 512
    )
      return null
    for (const q of r.questions) {
      if (
        !Object.hasOwn(drillNames, q.skill) ||
        !holes.includes(q.reed.hole) ||
        typeof q.reed.slide !== 'boolean' ||
        typeof q.reed.draw !== 'boolean' ||
        typeof q.topD !== 'boolean' ||
        !acceptsSlide(q.skill, q.reed.slide) ||
        harp(q.reed, q.topD) !== q.target ||
        !Number.isInteger(q.a4) ||
        q.a4 < 400 ||
        q.a4 > 480 ||
        !Number.isInteger(q.tolerance) ||
        q.tolerance < 1 ||
        q.tolerance > 100
      )
        return null
    }
    return r
  } catch {
    return null
  }
}
// Input rows are newest first. A later success resolves the original prompt only.
export function mistakes(rows: Attempt[]) {
  const newest = new Map<string, DrillRecord>()
  for (const row of rows) if (isDrill(row) && !newest.has(key(row))) newest.set(key(row), row)
  return [...newest.values()].filter((r) => !r.passed)
}
export function heatmap(rows: Attempt[], topD: boolean) {
  const cells = Array.from({ length: 48 }, () => ({ total: 0, hits: 0 }))
  for (const row of rows) {
    if (!isDrill(row)) continue
    const i = isFind(row.skill) && row.passed ? row.answer.index : cell(row.reed)
    if (i === 47 && topD !== row.topD) continue
    const entry = cells[i]!
    entry.total++
    if (row.passed) entry.hits++
  }
  return cells
}
