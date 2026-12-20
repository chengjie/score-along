import type { PracticeMode } from './scorePlayback'

export const practiceModes = {
  free: '自由读谱',
  demo: '示范跟奏',
  beat: '节拍跟奏',
  wait: '等音练习',
  ramp: '智能提速',
} as const
export type SessionMode = keyof typeof practiceModes
export type GradeMode = '标准跟谱' | '等音慢练' | '智能提速'

export function sessionMode(playback: PracticeMode): SessionMode {
  return playback === 'challenge' ? 'beat' : playback
}
export function gradingMode(mode: SessionMode): GradeMode {
  if (mode === 'ramp') return '智能提速'
  if (mode === 'wait') return '等音慢练'
  return '标准跟谱'
}
export function needsMic(mode: SessionMode, mic: boolean) {
  return mode === 'beat' ? mic : mode === 'wait' || mode === 'ramp'
}
export function playbackMode(mode: SessionMode, challenge: boolean): PracticeMode {
  if (mode === 'free' || mode === 'demo') return mode
  return mode === 'beat' && challenge ? 'challenge' : 'beat'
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
