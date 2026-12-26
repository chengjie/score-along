import { expect, it } from 'vitest'
import {
  noteAdvice,
  noteComparison,
  noteDetails,
  noteSummary,
  scoreBreakdown,
  scoreFeedback,
} from '../src/learning/scoreFeedback'
import { compare, type NoteResult } from '../src/learning/follow'
import { makeSteps } from '../src/learning/phrasing'

const hit: NoteResult = { index: 4, issues: [], cents: -3, delay: 5, score: 100, duration: 600 }

it('按独立起音分项统计，漏音不达标，延音和休止上的多奏按次数单列', () => {
  const steps = makeSteps([
    [69, 1],
    [69, 1],
    [null, 1],
    [69, 1],
    [69, 1],
  ])
  steps[0].tieOut = steps[1].tieIn = true
  const { notes } = compare(steps, 0, 4, 60, 25, [
    { begin: 0, end: 1300, midi: 69, ms: 1300 },
    { begin: 1500, end: 1900, midi: 69, ms: 400 },
    { begin: 2000, end: 2100, midi: 69, ms: 100 },
    { begin: 2200, end: 2310, midi: 69, ms: 110 },
    { begin: 3150, end: 4150, midi: 70, ms: 1000 },
  ])
  expect(scoreBreakdown(steps, notes)).toEqual({
    total: 3,
    pitch: 1,
    timing: 1,
    duration: 1,
    missed: 1,
    extra: 3,
  })
  expect(noteComparison(steps, notes[2], 60, 4)).toBe('')
  expect(noteComparison(steps, notes[4], 60, 4)).toBe('')
  expect(scoreBreakdown(steps, [])).toEqual({
    total: 0,
    pitch: 0,
    timing: 0,
    duration: 0,
    missed: 0,
    extra: 0,
  })
})

it('跨小节延音按选段截取，点到延音中途仍可对照完整时值', () => {
  const steps = makeSteps([
    [69, 1],
    [69, 2],
    [69, 1],
    [69, 1],
    [69, 1],
  ])
  for (let i = 1; i < steps.length; i++) steps[i - 1].tieOut = steps[i].tieIn = true
  const { notes } = compare(steps, 1, 3, 120, 25, [{ begin: 0, end: 2000, midi: 69, ms: 2000 }])
  expect(scoreBreakdown(steps, notes)).toEqual({
    total: 1,
    pitch: 1,
    timing: 1,
    duration: 1,
    missed: 0,
    extra: 0,
  })
  const detail = '音高准确 · 起音准时 · 实奏 2 秒 / 应奏 2 秒'
  expect(noteComparison(steps, notes[0], 120, 3)).toBe(detail)
  expect(noteComparison(steps, notes[2], 120, 3, 1)).toBe(detail)
  expect(
    noteComparison(steps, { ...notes[2], cents: null, delay: null, issues: ['多奏'] }, 120, 3),
  ).toBe('')
})

it('分项采用判分前的原始精度，逐音列出音高、起音方向和时值对照', () => {
  const steps = makeSteps([
    [69, 1],
    [69, 1],
  ])
  const { notes } = compare(steps, 0, 1, 120, 25, [
    { begin: 150, end: 450, midi: 69.32, ms: 300 },
    { begin: 490, end: 990, midi: 68.749, ms: 500 },
  ])
  expect(scoreBreakdown(steps, notes)).toEqual({
    total: 2,
    pitch: 0,
    timing: 1,
    duration: 1,
    missed: 0,
    extra: 0,
  })
  expect(noteComparison(steps, notes[0], 120, 1)).toBe(
    '偏高 32 音分 · 晚 150 毫秒 · 实奏 0.3 秒 / 应奏 0.5 秒',
  )
  expect(noteComparison(steps, notes[1], 120, 1)).toBe(
    '偏低 25 音分 · 早 10 毫秒 · 实奏 0.5 秒 / 应奏 0.5 秒',
  )
})

it('marks only the played range, preserving the score indices and compound errors', () => {
  const marks = scoreFeedback([
    hit,
    { ...hit, index: 5, issues: ['拖拍', '时值短'] },
    { ...hit, index: 6, issues: ['偏低', '抢拍'] },
    { ...hit, index: 7, issues: ['偏高', '多奏'] },
    { ...hit, index: 8, issues: ['错音', '时值长'] },
    { ...hit, index: 9, issues: ['漏音'] },
  ])
  expect(marks.feedback).toEqual({
    4: 'good',
    5: 'timing',
    6: 'pitch',
    7: 'miss',
    8: 'miss',
    9: 'miss',
  })
  expect(marks.errors).toEqual({
    5: '拖拍、时值短',
    6: '偏低、抢拍',
    7: '偏高、多奏',
    8: '错音、时值长',
    9: '漏音',
  })
  expect(scoreFeedback([])).toEqual({ feedback: {}, errors: {} })
})

it('distinguishes missing evidence from exactly on-time or in-tune notes', () => {
  expect(noteDetails(hit)).toBe('准确 · -3 ¢ · 起音 +5 ms · 持续 600 ms')
  expect(noteDetails({ ...hit, delay: -160, cents: 35, issues: ['偏高', '抢拍'] })).toBe(
    '偏高、抢拍 · +35 ¢ · 起音 -160 ms · 持续 600 ms',
  )
  expect(noteDetails({ ...hit, delay: 0, cents: 0 })).toContain('0 ¢ · 起音 0 ms')
  expect(noteDetails({ ...hit, issues: ['漏音'], cents: null, delay: null, duration: 0 })).toBe('漏音')
})

it('suggests actions for the selected note, not the first issue in its bar', () => {
  expect(noteAdvice(hit)).toBe('')
  const detail = noteAdvice({ ...hit, issues: ['偏高', '拖拍'] })
  expect(detail).toContain('降低音高')
  expect(detail).toContain('提前准备')
  expect(noteAdvice({ ...hit, issues: ['时值短'] })).toContain('保持')
})

it('shows the relevant number in the compact result, even with several issues', () => {
  expect(noteSummary({ ...hit, issues: ['错音', '抢拍'], cents: 1200, delay: -150 })).toBe(
    '错音 +1200 ¢',
  )
  expect(noteSummary({ ...hit, issues: ['抢拍'], delay: -150 })).toBe('抢拍 -150 ms')
  expect(noteSummary({ ...hit, issues: ['时值短'] })).toBe('时值短 600 ms')
  expect(noteSummary({ ...hit, issues: ['漏音'], cents: null, delay: null })).toBe('漏音')
  expect(noteSummary({ ...hit, issues: ['多奏'] })).toBe('多奏')
})
