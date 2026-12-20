import { expect, test } from 'vitest'
import {
  gradingMode,
  loopSummary,
  needsMic,
  playbackMode,
  practicePlan,
  practiceModes,
  readLoopPrefs,
  sessionMode,
  type SessionMode,
} from '../src/learning/scoreModes'
import { readRhythm } from '../src/learning/scorePlayback'
import { resolveTone } from '../src/tones'

test('only deliberate scoring uses the microphone, and the old challenge is a beat setting', () => {
  const modes = Object.keys(practiceModes) as SessionMode[]
  expect(modes.filter((mode) => needsMic(mode, false))).toEqual(['wait', 'ramp'])
  expect(modes.filter((mode) => needsMic(mode, true))).toEqual(['beat', 'wait', 'ramp'])
  expect(sessionMode('challenge')).toBe('beat')
  expect(modes.map((m) => playbackMode(m, true))).toEqual(['free', 'demo', 'challenge', 'beat', 'beat'])
  expect(playbackMode('beat', false)).toBe('beat')
  expect(modes.filter((m) => needsMic(m, true)).map(gradingMode)).toEqual([
    '标准跟谱',
    '等音慢练',
    '智能提速',
  ])
})

test('loop options validate each field independently and preserve legacy continuous practice', () => {
  expect(readLoopPrefs()).toEqual({ repeatCount: 0, restSeconds: 0 })
  expect(readLoopPrefs({ repeatCount: 3, restSeconds: 4 })).toEqual({ repeatCount: 3, restSeconds: 0 })
  expect(readLoopPrefs({ repeatCount: -1, restSeconds: 5 })).toEqual({ repeatCount: 0, restSeconds: 5 })
})

test('bookmark descriptions use the same loop defaults as restoring a saved range', () => {
  expect(loopSummary({ loop: true })).toBe('无限循环 · 无间隔')
  expect(loopSummary({ loop: false })).toBe('不循环')
  const settings = { repeatCount: 3, restSeconds: 5 }
  expect(loopSummary({ loop: true, ...settings })).toBe('循环 3 遍 · 间隔 5 秒')
  expect(loopSummary({ loop: false, ...settings })).toBe('不循环（开启后 3 遍 · 间隔 5 秒）')
})

test('the library card and slow practice show only the active passes and pauses', () => {
  expect(practicePlan({ loop: true, repeatCount: 2 })).toBe('跟练 2 遍')
  expect(practicePlan({ loop: true, repeatCount: 3, restSeconds: 5 })).toBe('跟练 3 遍 · 间隔 5 秒')
  expect(practicePlan({ loop: false, repeatCount: 3, restSeconds: 5 })).toBe('跟练 1 遍')
  expect(practicePlan({ loop: true })).toBe('无限循环')
  expect(practicePlan({ loop: true, restSeconds: 2 })).toBe('无限循环 · 间隔 2 秒')
})

test('demo follows the selected instrument unless the user chose a specific timbre', () => {
  const { voice } = readRhythm(null)
  expect(voice).toBe('auto')
  expect(['harmonica', 'piano', 'guitar', 'voice'].map((i) => resolveTone(voice, i))).toEqual([
    'harmonica',
    'piano',
    'guitar',
    'piano',
  ])
  for (const tone of ['piano', 'guitar', 'harmonica', 'flute', 'violin'])
    expect(resolveTone(readRhythm(JSON.stringify({ voice: tone })).voice, 'voice')).toBe(tone)
})
