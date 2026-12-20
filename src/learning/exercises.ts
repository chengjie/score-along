import { trainingNames } from './harpTraining'
import type { Attempt, Settings, Instrument } from './session'
export type ExerciseTarget = Pick<
  Attempt,
  'skill' | 'instrument' | 'target' | 'a4' | 'tolerance' | 'topD'
>
export function exerciseSettings(settings: Settings, row?: ExerciseTarget | null): Settings {
  return {
    a4: row?.a4 ?? settings.a4,
    tolerance: row?.tolerance ?? settings.tolerance,
    topD: row?.topD ?? settings.topD,
  }
}
export const exerciseNames: Record<string, string> = {
  ...trainingNames,
  'ear-note': '单音听辨',
  'ear-interval': '音程辨认',
  'ear-theory': '乐理自测',
  beat: '拍击训练',
  'midi-keys': '钢琴 MIDI 同时按键',
  'guitar-standard': '指板找音 · 标准',
  'guitar-dropD': '指板找音 · Drop D',
  'guitar-openG': '指板找音 · Open G',
  'guitar-shift': '吉他换把自评',
}
export function exercise(
  settings: Settings,
  skill: string,
  target: number,
  text: string,
  score: number,
  instrument: Instrument = 'theory',
  index = 0,
  duration = 0,
  sessionId = crypto.randomUUID(),
): Attempt {
  return {
    a4: settings.a4,
    topD: settings.topD,
    tolerance: settings.tolerance,
    kind: 'exercise',
    skill,
    target,
    instrument,
    score,
    passed: score >= 75,
    id: crypto.randomUUID(),
    time: Date.now(),
    sessionId,
    duration,
    scoringVersion: 1,
    reed: null,
    answer: { type: 'choice', index, text },
  }
}
