import { test, expect } from 'vitest'
import { pitchTask, PracticeRound, taskKey, recover, readBookmark } from '../src/learning/session'
const prefs = { a4: 440, tolerance: 25, topD: false }
const strict = pitchTask(prefs, 'voice', 69)
const free = { ...strict, skill: 'pitch-octave' }
test.each([220, 880])('independent scoring modes for %s Hz', (hz) => {
  const r = new PracticeRound()
  for (const t of [strict, free]) {
    r.begin(t)
    for (let i = 0; i < 3000; i += 50) r.frame(i, hz)
    const s = r.frame(3000, hz)
    if (s?.phase !== 'done') throw Error()
    expect(s.row.score).toBe(t === free ? 100 : 0)
    expect(recover(s.row, prefs)).toEqual(t)
    expect(readBookmark(JSON.stringify({ sessionId: 's', task: t }))?.task).toEqual(t)
  }
  expect(taskKey(strict)).not.toEqual(taskKey(free))
  expect(pitchTask(free, 'harmonica', 69).skill).toBe('pitch')
})
