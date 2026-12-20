import { expect, it } from 'vitest'
import { noteAdvice, noteDetails, noteSummary, scoreFeedback } from '../src/learning/scoreFeedback'
import type { NoteResult } from '../src/learning/follow'

const hit: NoteResult = { index: 4, issues: [], cents: -3, delay: 5, score: 100, duration: 600 }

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
