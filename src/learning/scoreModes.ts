import type { PracticeMode } from './scorePlayback'

export const practiceModes = {
  free: '自由读谱',
  wait: '逐音练习',
  beat: '跟谱练习',
  ramp: '提速训练',
} as const
export type SessionMode = keyof typeof practiceModes
// These values identify historical reviews and must remain stable across UI renames.
export type GradeMode = '标准跟谱' | '等音慢练' | '智能提速'

export function sessionMode(playback: PracticeMode): SessionMode {
  // Opening a score never restores a microphone mode.
  return playback === 'free' ? 'free' : 'beat'
}
export function gradingMode(mode: SessionMode): GradeMode {
  if (mode === 'ramp') return '智能提速'
  if (mode === 'wait') return '等音慢练'
  return '标准跟谱'
}
export function playbackMode(mode: SessionMode, challenge: boolean): PracticeMode {
  if (mode === 'free') return 'free'
  return mode === 'beat' && challenge ? 'challenge' : 'beat'
}

// Pitch detection in step-by-step practice is independent of grading.
// Recording is always opt-in and does not determine how the score advances.
export function practiceControls(mode: SessionMode, scoreEnabled: boolean) {
  const follow = mode === 'beat'
  const scored = mode === 'ramp' || (follow && scoreEnabled)
  return {
    useJudge: scored || mode === 'wait',
    scored,
    canScore: follow,
    canRecord: follow || mode === 'ramp',
    canMix: follow && !scored,
  }
}
export const loopCounts = [0, 2, 3, 5, 10]
export const restTimes = [0, 2, 5, 10]
export function readLoopPrefs(value?: { repeatCount?: number; restSeconds?: number }) {
  const { repeatCount = 0, restSeconds = 0 } = value ?? {}
  return {
    repeatCount: loopCounts.includes(repeatCount) ? repeatCount : 0,
    restSeconds: restTimes.includes(restSeconds) ? restSeconds : 0,
  }
}

type LoopSettings = { loop: boolean; repeatCount?: number; restSeconds?: number }

// The card and the guide describe the passes that will actually run.
export function practicePlan(value: LoopSettings) {
  if (!value.loop) return '跟练 1 遍'
  const { repeatCount, restSeconds } = readLoopPrefs(value)
  const turns = repeatCount ? '跟练 ' + repeatCount + ' 遍' : '无限循环'
  return turns + (restSeconds ? ' · 间隔 ' + restSeconds + ' 秒' : '')
}

export function loopSummary(value: LoopSettings) {
  const { repeatCount, restSeconds } = readLoopPrefs(value)
  if (!value.loop && !repeatCount && !restSeconds) return '不循环'
  const count = repeatCount ? repeatCount + ' 遍' : '不限遍数'
  const interval = restSeconds ? '间隔 ' + restSeconds + ' 秒' : '无间隔'
  if (!value.loop) return '不循环（开启后 ' + count + ' · ' + interval + '）'
  return (repeatCount ? '循环 ' + count : '无限循环') + ' · ' + interval
}
