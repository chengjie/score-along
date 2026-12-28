import { afterEach, expect, test, vi } from 'vitest'
import { makeSteps } from '../src/learning/phrasing'
import type { PracticeReview } from '../src/learning/practiceReview'
import { matchesTape, reviewWindow, reviewSamples } from '../src/learning/reviewAudio'
import { makeTape, rate, retainedReview, type Tape } from '../src/learning/tape'
import { put } from '../src/learning/shelf'

vi.mock('../src/learning/shelf', () => ({ put: vi.fn() }))
afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

const steps = makeSteps([
  [60, 1],
  [60, 2],
  [null, 1],
  [64, 1],
  [64, 1],
  [65, 3],
])
steps[3].tieOut = steps[4].tieIn = true
const previous: PracticeReview = {
  kind: 'practiceReview',
  id: 'before',
  time: 1,
  sheet: 'sheet',
  version: 'a'.repeat(64),
  instrument: 'piano',
  mode: '标准跟谱',
  left: 1,
  right: 5,
  bpm: 120,
  a4: 440,
  tolerance: 25,
  topD: false,
  score: 100,
  notes: steps.slice(1).map((s, i) => ({
    index: i + 1,
    issues: [],
    delay: s.midi === null ? null : 0,
    cents: s.midi === null ? null : 0,
    duration: s.midi === null ? 0 : s.tieOut || s.tieIn ? 1000 : s.length * 500,
    score: 100,
  })),
  tape: 'first',
}
const current = { ...structuredClone(previous), id: 'after', time: 2, tape: 'second' }
previous.notes[2].delay = -100
current.notes[2].delay = 100

test('对照共用同一首拍和窗口，前次较早和本次较晚的部分都能听到', () => {
  expect(reviewWindow(steps, previous, current)).toEqual({ start: 0, end: rate * 4, total: rate * 4 })
  const tied = reviewWindow(steps, previous, current, 3)
  expect(tied).toEqual({ start: 0.9 * rate, end: 3.1 * rate, total: 4 * rate })
  expect(reviewWindow(steps, previous, current, 4)).toEqual(tied)
  expect(reviewWindow(steps, current, previous, 4)).toEqual(tied)
  expect(reviewWindow(steps, previous, current, 2)).toEqual({
    start: rate / 2,
    end: rate * 2,
    total: 4 * rate,
  })
  expect(reviewWindow(steps, previous, current, 0)).toBeUndefined()
  expect(reviewWindow(steps, previous, current, 6)).toBeUndefined()
  expect(reviewWindow(steps, previous, previous)).toBeUndefined()
  for (const changed of [{ bpm: 90 }, { sheet: 'other' }, { left: 0 }, { version: 'b'.repeat(64) }]) {
    expect(reviewWindow(steps, previous, { ...current, ...changed })).toBeUndefined()
  }
})

test('录音库只允许与评分双向匹配、未过期且长度准确的原声', () => {
  const tape = { ...makeTape(new Int16Array(8), '测试', 120, 'sheet'), id: 'first', reviewId: 'before' }
  expect(matchesTape(previous, tape, 8)).toBe(true)
  expect(matchesTape(previous, { ...tape, sheet: undefined }, 8)).toBe(true)
  expect(matchesTape(previous, { ...tape, expires: 20 }, 8, 19)).toBe(true)
  expect(matchesTape(previous, undefined, 8)).toBe(false)
  expect(matchesTape(previous, tape, 9)).toBe(false)
  expect(matchesTape(previous, tape, 7)).toBe(false)
  for (const changed of [
    { id: 'second' },
    { sheet: 'other' },
    { reviewId: undefined },
    { reviewId: 'other' },
    { harmonicaShift: 12 },
    { bpm: 90 },
    { start: 0.02 },
    { expires: 20 },
  ]) {
    expect(matchesTape(previous, { ...tape, ...changed }, 8, 20)).toBe(false)
  }
  expect(retainedReview(tape, { ...tape, title: '改名', star: true })).toBe('before')
  for (const changed of [
    { id: 'other' },
    { sheet: 'other' },
    { bpm: 72 },
    { start: 1 },
    { audio: 'AAAA' },
    { harmonicaShift: 12 },
  ]) {
    expect(retainedReview(tape, { ...tape, ...changed })).toBeUndefined()
  }
})

test('从任意采样起点读取片段，保留首尾和静音', () => {
  const data = new Int16Array([0, 4, -5, -32768, 32767, 0, -1, 9])
  for (const total of [6, 7, 8]) {
    const tape = makeTape(data.slice(0, total), '测试', 120)
    for (let start = 0; start < total; start++) {
      for (let end = start + 1; end <= total; end++) {
        expect(reviewSamples(tape, { start, end, total })).toEqual(data.subarray(start, end))
      }
    }
  }
})

const source = { id: 'sheet', title: '测试', range: '选段', bpm: 120, guided: false }
async function createTake() {
  vi.stubGlobal('localStorage', { getItem: () => null })
  const { usePracticeRecording } = await import('../src/learning/usePracticeRecording')
  return usePracticeRecording()
}

test.each([12, 2, -3])(
  '录音保存本遍口琴实奏偏移 %i，只与实奏音高相同的评分关联',
  async (harmonicaShift) => {
    const take = await createTake()
    take.startScore({ ...source, harmonicaShift }, 0, 4000)(new Float32Array(rate * 4), 0, rate)
    take.finish()
    expect(take.linkReview('before')).toBe(true)
    expect(put).not.toHaveBeenCalled()
    await take.save('sheet')
    const tape = vi.mocked(put).mock.calls[0][0] as Tape
    expect(tape.harmonicaShift).toBe(harmonicaShift)
    const review = { ...previous, instrument: 'harmonica', tape: tape.id } as const
    expect(matchesTape(review, tape, 4 * rate)).toBe(false)
    expect(matchesTape({ ...review, harmonicaShift }, tape, 4 * rate)).toBe(true)
  },
)

test('有效评分仅在明确保存录音时写入关联，换遍和清理时不沿用上次录音', async () => {
  const take = await createTake()
  take.beginScoreAttempt()
  const write = take.startScore(source, 1000, 4000)
  expect(take.linkReview('before')).toBe(false)
  write(new Float32Array(rate * 4), 1000, rate)
  take.finish()
  expect(take.linkReview('before')).toBe(true)
  expect(take.linkReview('wrong')).toBe(false)
  expect(put).not.toHaveBeenCalled()
  expect(take.state.tapeId).toBe('')
  await take.save('sheet')
  const tape = vi.mocked(put).mock.calls[0][0] as Tape
  expect(take.state.tapeId).toBe(tape.id)
  expect(take.state.reviewId).toBe('before')
  expect(matchesTape({ ...previous, tape: tape.id }, tape, 4 * rate)).toBe(true)
  take.beginScoreAttempt()
  expect(take.state.previousScore).toBe(true)
  expect(take.state.tapeId).toBe('')
  expect(take.state.reviewId).toBe('')
  expect(take.linkReview('after')).toBe(false)
  take.clear()
  expect(take.linkReview('after')).toBe(false)
})

test('中断或保存失败不会产生可关联的录音编号', async () => {
  const take = await createTake()
  take.startScore(source, 0, 4000)(new Float32Array(rate), 0, rate)
  take.finish()
  expect(take.state.partial).toBe(true)
  expect(take.linkReview('before')).toBe(false)
  await take.save('sheet')
  expect(vi.mocked(put).mock.calls[0][0]).not.toHaveProperty('reviewId')
  take.beginScoreAttempt()
  take.startScore(source, 0, 4000)(new Float32Array(rate * 4), 0, rate)
  take.finish()
  expect(take.linkReview('after')).toBe(true)
  vi.mocked(put).mockRejectedValueOnce(Error('full'))
  await take.save()
  expect(take.state.tapeId).toBe('')
  expect(take.state.saved).toBe(false)
  await take.save()
  expect(take.state.reviewId).toBe('after')
  expect(take.state.tapeId).not.toBe('')
  take.clear()
  expect(take.state.tapeId).toBe('')
  expect(take.state.reviewId).toBe('')
})
