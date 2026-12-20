import type { TrainingAnswer } from './harpTraining'
import { exerciseNames } from './exercises'
import { minimumInput, type PitchReport } from './trace'
import type { Signal } from '../detector'
import { drillNames, type Drill } from './harpDrills'
import { harp, fingerings, label, reference, Hold, type Reed } from '../music'
import { lessons } from './lessons'

export const instruments = {
  harmonica: '口琴',
  voice: '人声',
  piano: '钢琴',
  guitar: '吉他',
  general: '通用音准',
  theory: '乐理与节奏',
}
export type Instrument = keyof typeof instruments
export type Settings = { a4: number; tolerance: number; topD: boolean }
export type Target = { instrument: Instrument; target: number; reed: Reed | null }
export type Task = Settings & Target & { skill: string; kind: 'hold' | 'choice' }
export type Answer =
  | TrainingAnswer
  | { type: 'choice'; index: number; text: string }
  | { type: 'hold'; voicedMs: number; meanCents: number }
export type Attempt = {
  id: string
  time: number
  skill: string
  target: number
  passed: boolean
  duration: number
  score: number
  sessionId: string | null
  instrument: Instrument
  kind: Task['kind'] | 'drill' | 'exercise'
  scoringVersion: number
  a4: number | null
  tolerance: number | null
  topD: boolean | null
  reed: Reed | null
  report?: PitchReport | null
  answer: Answer | null
}
export const durationMs = 3000
export const passScore = 75

// A fingering is a requested route, never a claim about the position heard.
export function pitchTask(
  settings: Settings,
  instrument: Instrument,
  target: number,
  requested?: Reed | null,
): Task {
  const reed =
    instrument === 'harmonica'
      ? requested && harp(requested, settings.topD) === target
        ? { ...requested }
        : (fingerings(target, settings.topD)[0] ?? null)
      : null
  return {
    a4: settings.a4,
    topD: settings.topD,
    tolerance: settings.tolerance,
    kind: 'hold',
    skill:
      instrument === 'voice' && 'skill' in settings && settings.skill === 'pitch-octave'
        ? 'pitch-octave'
        : 'pitch',
    instrument,
    target,
    reed,
  }
}

export function lessonTask(settings: Settings, index: number): Task {
  const lesson = lessons[index]!
  return {
    ...pitchTask(settings, 'harmonica', harp(lesson.reed, settings.topD), lesson.reed),
    skill: lesson.id,
    kind: 'choice',
  }
}

export function recover(a: Attempt, prefs: Settings): Task {
  const settings = {
    a4: a.a4 ?? prefs.a4,
    tolerance: a.tolerance ?? prefs.tolerance,
    topD: a.topD ?? prefs.topD,
  }
  if (a.kind === 'choice')
    return lessonTask(
      settings,
      lessons.findIndex((l) => l.id === a.skill),
    )
  const t = pitchTask(settings, a.instrument, a.target, a.reed)
  if (a.instrument === 'voice' && a.skill === 'pitch-octave') t.skill = a.skill
  return t
}

export function taskKey(t: Pick<Task, 'skill' | 'instrument' | 'target' | 'reed'>) {
  if (t.skill === 'pitch-octave') return 'pitch:voice:octave:' + t.target
  if (t.skill !== 'pitch' || t.instrument === 'general') return t.skill
  const r = t.reed
  const position = r ? ':' + [r.hole, +r.draw, +r.slide].join('-') : ''
  return 'pitch:' + t.instrument + ':' + t.target + position
}
export function taskName(t: Pick<Task, 'skill' | 'instrument' | 'target'>) {
  if (t.skill === 'pitch-octave') return '人声 · 换八度模唱 ' + label(t.target)
  if (Object.hasOwn(exerciseNames, t.skill))
    return exerciseNames[t.skill] + (t.skill === 'beat' ? ' · ' + t.target + ' BPM' : '')
  if (Object.hasOwn(drillNames, t.skill)) return drillNames[t.skill as Drill] + ' · ' + label(t.target)
  if (t.skill !== 'pitch') return lessons.find((l) => l.id === t.skill)?.title ?? t.skill
  return instruments[t.instrument] + ' · 长音训练 ' + label(t.target)
}
export type Bookmark = { sessionId: string; task: Task }
export function readBookmark(raw: string | null): Bookmark | null {
  if (!raw) return null
  try {
    const { sessionId, task: t } = JSON.parse(raw)
    if (
      typeof sessionId !== 'string' ||
      !sessionId ||
      sessionId.length > 80 ||
      !Number.isInteger(t.a4) ||
      t.a4 < 400 ||
      t.a4 > 480 ||
      typeof t.topD !== 'boolean' ||
      !Number.isInteger(t.tolerance) ||
      t.tolerance < 1 ||
      t.tolerance > 100
    )
      return null
    if (t.kind === 'choice') {
      const i = lessons.findIndex((l) => l.id === t.skill)
      return i < 0 ? null : { sessionId, task: lessonTask(t, i) }
    }
    if (
      t.kind !== 'hold' ||
      t.instrument === 'theory' ||
      !Object.hasOwn(instruments, t.instrument) ||
      !Number.isInteger(t.target) ||
      t.target < 36 ||
      t.target > 108
    )
      return null
    if (
      t.reed &&
      (!Number.isInteger(t.reed.hole) ||
        t.reed.hole < 1 ||
        t.reed.hole > 12 ||
        typeof t.reed.draw !== 'boolean' ||
        typeof t.reed.slide !== 'boolean')
    )
      return null
    return { sessionId, task: pitchTask(t, t.instrument, t.target, t.reed) }
  } catch {
    return null
  }
}

// One round groups retries. An answer consumes the active task exactly once.
export class PracticeRound {
  private active?: { task: Task; hold?: Hold }
  constructor(readonly id: string = crypto.randomUUID()) {}
  begin(task: Task) {
    const snapshot = { ...task, reed: task.reed ? { ...task.reed } : null }
    this.active = {
      task: snapshot,
      hold:
        task.kind === 'hold'
          ? new Hold(
              reference(task.target, task.a4),
              task.tolerance,
              durationMs,
              task.instrument === 'voice' && task.skill === 'pitch-octave',
            )
          : undefined,
    }
  }
  cancel() {
    this.active = undefined
  }
  private finish(answer: Answer, score: number, passed: boolean): Attempt {
    const { task } = this.active!
    this.cancel()
    return {
      ...task,
      id: crypto.randomUUID(),
      time: Date.now(),
      sessionId: this.id,
      answer,
      score,
      passed,
      duration: task.kind === 'hold' ? durationMs : 0,
      scoringVersion: task.kind === 'hold' ? 2 : 1,
    }
  }
  choose(index: number) {
    if (this.active?.task.kind !== 'choice') return null
    const lesson = lessons.find((l) => l.id === this.active!.task.skill)
    const text = lesson?.choices[index]
    if (!lesson || !text) return null
    const passed = index === lesson.correct
    return this.finish({ type: 'choice', index, text }, passed ? 100 : 0, passed)
  }
  frame(time: number, hz: number | null, signal?: Signal) {
    const hold = this.active?.hold
    if (!hold) return null
    hold.push(time, hz, signal)
    if (!hold.done)
      return {
        phase: 'running',
        trace: hold.trace.points,
        percent: (100 * hold.elapsed) / hold.duration,
      } as const
    // Do not turn a disconnected or completely silent input into a failed answer.
    if (hold.voiced < hold.duration * minimumInput) {
      this.cancel()
      return { phase: 'empty' } as const
    }
    const answer: Answer = {
      type: 'hold',
      voicedMs: Math.round(hold.voiced),
      meanCents: hold.meanCents,
    }
    return {
      phase: 'done',
      trace: hold.trace.points,
      row: { ...this.finish(answer, hold.score, hold.score >= passScore), report: hold.trace.report() },
    } as const
  }
}
