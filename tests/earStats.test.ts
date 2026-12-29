import { expect, it } from 'vitest'
import type { EarReview } from '../src/learning/earReview'
import { earOverview, earStats } from '../src/learning/earStats'
import { earConfig } from '../src/learning/earTraining'

const config = earConfig('degree')
const right = { root: 60, answer: 4, choice: 4 }
const missed = { ...right, choice: 7 }
const reverse = { root: 60, answer: 7, choice: 4 }
const today = new Date(2026, 11, 29, 0, 10).getTime()
function review(fields: Partial<EarReview> = {}): EarReview {
  return {
    id: crypto.randomUUID(),
    time: today,
    kind: 'earReview',
    version: 1,
    a4: 440,
    config,
    tone: 'piano',
    source: 'free',
    answers: [right, missed],
    ...fields,
  }
}

it('counts local practice dates and weights each answer, keeping drills out of first attempts', () => {
  const reviews = [
    review({ source: 'weak', answers: [missed, missed, missed] }),
    review(),
    review({ source: 'daily', answers: [right], time: today - 30 * 60_000 }),
  ]
  expect(earOverview(reviews)).toEqual({
    days: 2,
    total: 6,
    first: { correct: 2, total: 3 },
    practice: { correct: 0, total: 3 },
  })
  expect(earStats(reviews, config)).toMatchObject({
    total: 3,
    correct: 2,
    recent: 3,
    weak: [4],
    mastered: [],
    pairs: [{ answer: 4, choice: 7, count: 1 }],
  })
})

it('combines keys and registers within one level, and keeps misses when narrowing the options', () => {
  const reviews = [
    review({
      config: { ...config, tonic: 2, octave: 5 },
      tone: 'harmonica',
      answers: [{ ...right, root: 74 }],
    }),
    review({ config: earConfig('interval'), answers: [right] }),
    review({ config: earConfig('degree', 1) }),
    review({ answers: [missed, reverse] }),
  ]
  const stats = earStats(reviews, { ...config, choices: [0, 4] })
  expect(stats).toMatchObject({
    total: 2,
    correct: 1,
    weak: [4],
    mastered: [],
    pairs: [],
    breakdown: [
      { answer: 0, total: 0, correct: 0 },
      { answer: 4, total: 2, correct: 1 },
    ],
  })
})

it('keeps lifetime totals but uses the newest 100 first answers for targeting, even mid-round', () => {
  const old = review({ answers: [missed, missed, right] })
  const reviews = [
    ...Array.from({ length: 9 }, () => review({ answers: Array(10).fill(right) })),
    review({ answers: Array(9).fill(right) }),
    old,
  ]
  expect(earStats(reviews, config)).toMatchObject({
    total: 102,
    correct: 100,
    recent: 100,
    weak: [],
    mastered: [4],
    pairs: [],
  })
  expect(old.answers).toEqual([missed, missed, right])
})

it('ranks directed mistakes by frequency and never treats a single hit as mastery', () => {
  const first = { root: 60, answer: 0, choice: 0 }
  const reviews = [review({ answers: [missed, missed, reverse, first] })]
  expect(earStats(reviews, config)).toMatchObject({
    weak: [4, 7],
    mastered: [],
    pairs: [
      { answer: 4, choice: 7, count: 2 },
      { answer: 7, choice: 4, count: 1 },
    ],
  })
  expect(earStats([review({ answers: [right, right, right, right, missed] })], config)).toMatchObject({
    weak: [],
    mastered: [4],
  })
  expect(earStats([], config)).toMatchObject({ weak: [], mastered: [], pairs: [], total: 0 })
})
