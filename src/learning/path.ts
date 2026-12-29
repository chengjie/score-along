import { tr } from '../i18n'
import { focusNames } from './instrumentNames'
import type { Sheet } from './scoreFiles'
import { variant } from './variants'
import { levels, topics, latest, type Study } from './curriculum'
import { earTypes, singing, type EarRow, type VoiceRow } from './musicianship'
import { taskName, type Attempt } from './session'
import type { PerformanceRow } from './follow'
import { vocalLabel } from './vocalShift'
import { resultKey } from './growth'
import type { Activity } from './studio'
import type { Item } from './shelf'
export { focusNames }
export type Exam = Item & {
  seed?: number
  kind: 'exam'
  level: number
  ids: number[]
  picks: string[]
  score: number
  duration: number
}
export type NewLog = Exam | Study | EarRow | VoiceRow | PerformanceRow | Activity
export type LearningAction = {
  target:
    | 'course'
    | 'ear'
    | 'sing'
    | 'harp'
    | 'piano'
    | 'guitar'
    | 'score'
    | 'attempt'
    | 'rhythm'
    | 'echo'
    | 'warm'
    | 'journal'
    | 'listen'
  seed?: number
  voice?: Pick<VoiceRow, 'root' | 'scale'>
  length?: number
  range?: Pick<
    PerformanceRow,
    'sheet' | 'left' | 'right' | 'bpm' | 'instrument' | 'mode' | 'register' | 'transpose'
  >
  sheet?: Sheet
  activity?: Activity
  index?: number
  row?: Attempt
  performance?: PerformanceRow
}
export type Event = {
  id: string
  time: number
  instrument: string
  name: string
  score: number | null
  duration: number
  action: LearningAction
}
export const examName = (level: number) =>
  level === -1 ? '入门能力测试' : '阶段考试 · ' + levels[level]
export function examIds(level: number, seed: number) {
  return level === -1
    ? levels.map((_, i) => 4 * i + ((i + seed) % 4))
    : topics.filter((t) => t.level === level).map((t) => t.id)
}
export function gradeExam(
  level: number,
  ids: number[],
  picks: string[],
  duration: number,
  seed?: number,
): Exam {
  if (
    picks.length !== ids.length ||
    !ids.length ||
    ids.some((id, i) => !variant(id, seed)?.options.includes(picks[i]))
  )
    throw Error(tr('path.answerAllQuestions'))
  const correct = ids.filter((id, i) => variant(id, seed).answer === picks[i]).length
  return {
    id: crypto.randomUUID(),
    seed,
    kind: 'exam',
    time: Date.now(),
    level,
    ids,
    picks,
    duration,
    score: Math.round((100 * correct) / ids.length),
  }
}
export function timeline(attempts: Attempt[], entries: NewLog[]): Event[] {
  const original: Event[] = attempts.map((row) => ({
    id: row.id,
    instrument: row.instrument,
    name: taskName(row),
    time: row.time,
    score: row.score,
    duration: row.duration,
    action: { target: 'attempt', row },
  }))
  const more = entries.map((r): Event => {
    const base = { id: r.id, time: r.time, duration: r.duration, instrument: 'theory' }
    switch (r.kind) {
      case 'activity':
        return {
          ...base,
          instrument: r.instrument,
          name: r.name,
          score: r.score,
          action: { target: 'course', activity: r },
        }
      case 'study':
        return {
          ...base,
          name: topics[r.topic].name,
          score: r.passed ? 100 : 0,
          action: { target: 'course', index: r.topic },
        }
      case 'ear':
        return {
          ...base,
          name: earTypes[r.mode],
          score: r.score,
          action: { target: 'ear', index: r.mode, seed: r.seed },
        }
      case 'singing':
        return {
          ...base,
          name: singing[r.mode],
          score: r.score,
          instrument: 'voice',
          action: { target: 'sing', index: r.mode, voice: { root: r.root, scale: r.scale } },
        }
      case 'performance':
        return {
          ...base,
          name:
            '跟谱 · ' +
            r.name +
            ' · ' +
            (r.left + 1) +
            '–' +
            (r.right + 1) +
            ' 音 · ' +
            r.bpm +
            ' BPM' +
            (r.instrument === 'voice' ? ' · ' + vocalLabel(r) : ''),
          score: r.score,
          instrument: r.instrument,
          action: { target: 'score', performance: r },
        }
      case 'exam':
        return {
          ...base,
          name: examName(r.level),
          score: r.score,
          action: {
            target: 'course',
            index: r.ids.find((id, i) => variant(id, r.seed).answer !== r.picks[i]) ?? r.ids[0],
          },
        }
    }
  })
  return [...original, ...more].sort((a, b) => b.time - a.time)
}
const dateKey = (t: number) => new Date(t).toDateString()
export function stats(events: Event[], now: number) {
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  const monday = new Date(today)
  monday.setDate(today.getDate() - ((today.getDay() + 6) % 7))
  const first = new Date(today.getFullYear(), today.getMonth(), 1)
  const days = new Set(events.map((e) => dateKey(e.time)))
  const cursor = new Date(today)
  if (!days.has(cursor.toDateString())) cursor.setDate(cursor.getDate() - 1)
  let streak = 0
  while (days.has(cursor.toDateString())) {
    streak++
    cursor.setDate(cursor.getDate() - 1)
  }
  return {
    days,
    streak,
    counts: [today, monday, first].map(
      (s) => events.filter((e) => e.time >= +s && e.time <= now).length,
    ),
  }
}
export function profiles(events: Event[]) {
  return Object.entries(focusNames).map(([id, name]) => {
    const rows = events.filter((r) => r.instrument === id)
    const groups = new Map<string, Event[]>()
    for (const e of rows)
      if (e.score !== null) {
        const performance = e.action?.performance
        const key =
          performance?.instrument === 'voice' || e.action?.activity?.vocal
            ? resultKey(e)
            : performance
              ? performance.sheet + ':' + e.name
              : e.name
        if (!groups.has(key)) groups.set(key, [])
        groups.get(key)!.push(e)
      }
    const scored = rows.filter((r) => r.score !== null)
    const skills = [...groups.values()]
      .map((a) => ({
        name: a[0].name,
        action: a[0].action,
        mean: Math.round(a.slice(0, 5).reduce((s, r) => s + r.score!, 0) / Math.min(a.length, 5)),
        count: a.length,
      }))
      .sort((a, b) => a.mean - b.mean)
    return {
      id,
      name,
      skills,
      count: rows.length,
      passed: scored.filter((r) => r.score! >= 75).length,
      scored: scored.length,
      minutes: Math.round(rows.reduce((s, r) => s + r.duration, 0) / 6000) / 10,
    }
  })
}
export function route(log: NewLog[], events: Event[], focus: string, now: number) {
  const progress = latest(log.filter((e): e is Study => e.kind === 'study'))
  const due = [...progress.values()].filter((s) => s.due <= now).sort((a, b) => a.due - b.due)[0]
  const tests = log.filter((e): e is Exam => e.kind === 'exam').sort((a, b) => b.time - a.time)
  const gaps: number[] = []
  const seen = new Set<number>()
  for (const test of tests)
    test.ids.forEach((id, i) => {
      if (seen.has(id)) return
      seen.add(id)
      const lesson = progress.get(id)
      if (
        variant(id, test.seed).answer !== test.picks[i] &&
        (!lesson?.passed || lesson.time < test.time)
      )
        gaps.push(id)
    })
  const weak = profiles(events).find((p) => p.id === focus)?.skills[0]
  const next = due?.topic ?? gaps[0] ?? topics.find((t) => !progress.get(t.id)?.passed)?.id ?? 0
  const actions: { title: string; reason: string; action: LearningAction }[] = [
    {
      title: topics[next].name,
      reason: due ? '到期或答错' : gaps.length ? '测评发现的薄弱点' : '课程进度',
      action: { target: 'course', index: next },
    },
  ]
  if (weak && weak.mean < 75)
    actions.push({ title: weak.name, reason: '近期平均 ' + weak.mean + ' 分', action: weak.action })
  const exercises: Record<string, LearningAction> = {
    harmonica: { target: 'harp' },
    piano: { target: 'piano' },
    guitar: { target: 'guitar' },
    voice: { target: 'sing', index: 1 },
    theory: { target: 'ear', index: 0 },
  }
  actions.push({
    title: (focusNames[focus as keyof typeof focusNames] ?? '乐理') + '专项',
    reason: '你的主练方向',
    action: exercises[focus] ?? exercises.theory,
  })
  return actions
}
export function calendar(year: number, month: number, events: Event[]) {
  const first = new Date(year, month, 1),
    last = new Date(year, month + 1, 0)
  const counts = new Map<string, number>()
  for (const e of events) counts.set(dateKey(e.time), (counts.get(dateKey(e.time)) ?? 0) + 1)
  return {
    pad: (first.getDay() + 6) % 7,
    cells: Array.from({ length: last.getDate() }, (_, i) => {
      const date = new Date(year, month, i + 1)
      return { date: date.toDateString(), day: i + 1, count: counts.get(date.toDateString()) ?? 0 }
    }),
  }
}
