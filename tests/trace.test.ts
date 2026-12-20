import { test, expect } from 'vitest'
import { PracticeRound, pitchTask } from '../src/learning/session'
import { Hold } from '../src/music'
import { feedback } from '../src/learning/trace'
test('brief input, silence and preview cannot create a failure', () => {
  const round = new PracticeRound()
  round.begin(pitchTask({ a4: 440, tolerance: 25, topD: false }, 'harmonica', 69))
  for (let i = 0; i <= 1000; i += 20) round.frame(i, 440, 'reference')
  for (let i = 1020; i < 4020; i += 20) round.frame(i, i > 2000 ? null : 440)
  expect(round.frame(4020, null)?.phase).toBe('empty')
})
test('segments use time weighting and separate real pauses from gaps', () => {
  const h = new Hold(440, 25)
  for (let i = 0; i <= 3000; i += 20)
    h.push(i + (i >= 900 ? 800 : 0), i < 200 || (i >= 1200 && i < 1400) ? null : i >= 2000 ? 425 : 440)
  h.push(3820, 425)
  expect(h.trace.report()).toMatchObject({ onsetMs: 200, pauseMs: 200, segments: [0, -2, -60] })
  expect(feedback(h.trace.report(), 25)).toContain('尾音下滑')
  expect(h.score).toBeLessThan(60)
})
test('noise without silence is not reported as a pause', () => {
  const h = new Hold(440, 25)
  for (let ms = 0; ms <= 3000; ms += 20) {
    const unclear = ms >= 800 && ms < 1100
    h.push(ms, unclear ? null : 440, unclear ? 'unclear' : 'voiced')
  }
  expect(h.trace.report().pauseMs).toBe(0)
  expect(h.score).toBeLessThan(100)
})
