import { tr } from '../i18n'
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
  if (!value.loop) return tr('scoreModes.playAlongOnce')
  const { repeatCount, restSeconds } = readLoopPrefs(value)
  const turns = repeatCount
    ? tr('scoreModes.playAlong') + repeatCount + tr('phrasePractice.passes')
    : tr('scoreModes.loopForever')
  return turns + (restSeconds ? tr('scoreModes.rest') + restSeconds + tr('captureStudio.s') : '')
}

export function loopSummary(value: LoopSettings) {
  const { repeatCount, restSeconds } = readLoopPrefs(value)
  if (!value.loop && !repeatCount && !restSeconds) return tr('scoreModes.loopOff')
  const count = repeatCount ? repeatCount + tr('phrasePractice.passes') : tr('scoreModes.unlimited')
  const interval = restSeconds
    ? tr('scoreModes.rest2') + restSeconds + tr('captureStudio.s')
    : tr('scoreModes.noRest')
  if (!value.loop) return tr('scorePractice.loopDisabled', { v0: count, v1: interval })
  return (repeatCount ? tr('scoreModes.loop') + count : tr('scoreModes.loopForever')) + ' · ' + interval
}
