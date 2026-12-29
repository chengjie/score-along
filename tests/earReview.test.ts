import { expect, test } from 'vitest'
import { decode, encode, type ArchiveItem } from '../src/learning/archive'
import { validEarReview, type EarReview } from '../src/learning/earReview'
import { canStore, put, saveGroup } from '../src/learning/shelf'

const round: EarReview = {
  id: crypto.randomUUID(),
  kind: 'earReview',
  version: 1,
  time: 1700000000000,
  config: { mode: 'degree', level: 0, tonic: 0, choices: [0, 4, 7] },
  source: 'free',
  a4: 442,
  tone: 'piano',
  answers: [
    { root: 60, answer: 4, choice: 7 },
    { root: 60, answer: 0, choice: 0 },
  ],
}

function archive(...items: ArchiveItem[]) {
  return encode({
    core: {
      version: 1,
      attempts: [],
      preferences: {
        a4: 440,
        topD: false,
        tolerance: 25,
        low: 48,
        high: 72,
        minutes: 5,
        tone: 'auto',
        dynamics: 'normal',
      },
    },
    local: {},
    banks: [],
    items,
  })
}

test('完整备份分别保留练耳首答、未完成轮次、专项训练和只读旧记录', async () => {
  const items: ArchiveItem[] = [
    round,
    {
      ...round,
      id: 'height',
      source: 'weak',
      tone: 'harmonica',
      config: { mode: 'height', level: 0, tonic: 0, choices: [-1, 0, 1] },
      answers: [{ root: 64, answer: -1, choice: 0 }],
    },
    {
      ...round,
      id: 'interval',
      source: 'daily',
      config: { mode: 'interval', level: 0, tonic: 0, choices: [3, 4, 7] },
      answers: Array(10).fill({ root: 60, answer: 3, choice: 4 }),
    },
    { id: 'old', kind: 'ear', time: 1, mode: 0, seed: 0, score: 100, duration: 1200, choice: 'C' },
  ]
  expect(canStore(round.kind)).toBe(true)
  expect(canStore('ear')).toBe(false)
  expect((await decode(archive(...items))).items).toEqual(items)
  await expect(decode(archive(round, round))).rejects.toThrow()
})

test('练耳记录拒绝越界答案、超长轮次、未知版本和附带录音，写入与恢复均校验', async () => {
  const answer = round.answers[0]
  expect(validEarReview(Object.assign([], round))).toBe(false)
  for (const change of [
    { id: '' },
    { id: 'a'.repeat(129) },
    { time: -1 },
    { time: 253402300800000 },
    { version: 2 },
    { source: 'exam' },
    { tone: 'unknown' },
    { a4: 399 },
    { a4: 481 },
    { a4: NaN },
    { config: null },
    { config: { ...round.config, choices: [0, 4] } },
    { answers: [] },
    { answers: Array(11).fill(answer) },
    { answers: new Array(1) },
    { answers: [{ ...answer, root: -1 }] },
    { answers: [{ ...answer, answer: 2 }] },
    { answers: [{ ...answer, choice: 5 }] },
    { answers: [{ ...answer, audio: 'raw' }] },
    { audio: 'raw' },
  ]) {
    const bad = { ...round, ...change } as EarReview
    expect(validEarReview(bad)).toBe(false)
    await expect(decode(archive(bad))).rejects.toThrow('备份内容无效')
  }
  const empty = { ...round, answers: [] }
  await expect(put(empty)).rejects.toThrow('练耳记录无效')
  await expect(saveGroup([round, empty])).rejects.toThrow('练耳记录无效')
})
