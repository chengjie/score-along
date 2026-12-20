import { test, expect } from 'vitest'
import { harp, reference } from '../src/music'
import {
  PracticeRound,
  lessonTask,
  pitchTask,
  readBookmark,
  recover,
  taskKey,
  type Task,
  type Attempt,
} from '../src/learning/session'
import { normalize, progress } from '../src/learning/progress'

const prefs = { a4: 442, tolerance: 15, topD: true }
const a = pitchTask(prefs, 'harmonica', 72, { hole: 4, slide: false, draw: false })
const b = pitchTask(prefs, 'harmonica', 72, { hole: 5, slide: false, draw: false })
const c = pitchTask(prefs, 'voice', 72)
function play(t: Task, hz = reference(t.target, t.a4), round = new PracticeRound()) {
  round.begin(t)
  for (let i = 0; i < 3000; i += 20) round.frame(i, hz)
  const outcome = round.frame(3000, hz)
  if (outcome?.phase !== 'done') throw Error('expected result')
  return outcome.row
}
test('new task is a frozen snapshot, never a measurement of the requested fingering', () => {
  const round = new PracticeRound('session1')
  const src = structuredClone(a)
  round.begin(src)
  src.reed!.hole = 6
  src.tolerance = 35
  for (let i = 0; i < 3000; i += 25) round.frame(i, reference(72, 442))
  const step = round.frame(3000, reference(72, 442))
  expect(step).toMatchObject({
    phase: 'done',
    row: {
      sessionId: 'session1',
      tolerance: 15,
      reed: a.reed,
      score: 100,
      scoringVersion: 2,
      answer: { type: 'hold', meanCents: 0, voicedMs: 3000 },
    },
  })
  expect(round.frame(3020, 440)).toBeNull()
  expect(play(a, 440, round)).toMatchObject({ sessionId: 'session1', passed: false })
})
test('pitch and quiz share a round ID, invalid answers and cancellation do not count', () => {
  const round = new PracticeRound()
  round.begin(lessonTask(prefs, 0))
  expect(round.choose(23)).toBeNull()
  expect(round.choose(1)).toMatchObject({
    kind: 'choice',
    target: 62,
    answer: { text: 'D4', index: 1 },
    sessionId: round.id,
    passed: true,
  })
  expect(round.choose(0)).toBeNull()
  round.begin(lessonTask(prefs, 1))
  expect(round.choose(1)).toMatchObject({ target: 65, answer: { text: 'E4', index: 1 }, passed: false })
  round.begin(a)
  round.cancel()
  expect(round.frame(30, 440)).toBeNull()
  expect(play(c, reference(72, 442), round).sessionId).toBe(round.id)
})
test('silence cannot turn into a scored miss', () => {
  const round = new PracticeRound()
  round.begin(c)
  for (let i = 0; i < 3000; i += 20) round.frame(i, null)
  expect(round.frame(3000, null)).toEqual({ phase: 'empty' })
})
test('voice, alternate routes, target and legacy progress are independent', () => {
  const old = normalize({
    id: 'old',
    skill: 'pitch',
    time: 1,
    target: 72,
    passed: true,
    score: 90,
    duration: 3000,
  } as Attempt)
  expect(old.instrument).toBe('general')
  expect(old.reed).toBeNull()
  expect(old.a4).toBeNull()
  const third = pitchTask(prefs, 'voice', 69)
  const list = [play(a), play(a), play(a), play(b), play(c), play(third), old]
  const s = progress(list, Date.now() + 86401000)
  expect(Object.keys(s.stats)).toHaveLength(5)
  expect(s.due).toEqual([taskKey(a)])
  expect(s.stats[taskKey(b)]?.attempts).toBe(1)
  expect(s.stats[taskKey(c)]?.attempts).toBe(1)
  expect(s.stats.pitch?.attempts).toBe(1)
})
test('48 routes in both configurations survive resume and replay including the upper draw note', () => {
  for (const topD of [true, false])
    for (const slide of [true, false])
      for (const draw of [true, false])
        for (let hole = 1; hole <= 12; hole++) {
          const reed = { hole, slide, draw }
          const task = pitchTask({ ...prefs, topD }, 'harmonica', harp(reed, topD), reed)
          expect(recover(play(task), { a4: 440, topD: !topD, tolerance: 35 })).toEqual(task)
          const bookmark = { sessionId: 's1', task }
          expect(readBookmark(JSON.stringify(bookmark))).toEqual(bookmark)
        }
  expect(readBookmark('invalid')).toBeNull()
  expect(
    readBookmark(JSON.stringify({ sessionId: 's', task: { ...a, reed: { ...a.reed, hole: 13 } } })),
  ).toBeNull()
})
