import { test, expect } from 'vitest'
import { Hold, reference } from '../src/music'
import { PracticeRound, pitchTask, readBookmark } from '../src/learning/session'
import { key, grade, restoreRound, newRound, pool } from '../src/learning/harpDrills'
import { feedback } from '../src/learning/trace'
import { createDetector } from '../src/detector'
const settings = { a4: 440, topD: false, tolerance: 25 }
test('raw cents and raw coverage decide thresholds before display rounding', () => {
  const testPitch = (cents: number) => {
    const hold = new Hold(440, 25)
    for (let t = 0; t <= 3000; t += 20) hold.push(t, 440 * 2 ** (cents / 1200))
    return hold.score
  }
  expect(testPitch(25.3)).toBe(0)
  expect(testPitch(-25.1)).toBe(0)
  expect(testPitch(25)).toBe(100)
  for (const [until, pass] of [
    [2240, false],
    [2250, true],
  ] as const) {
    const round = new PracticeRound()
    round.begin(pitchTask(settings, 'voice', 69))
    for (let t = 0; t < 3000; t += 10) round.frame(t, t <= until ? 440 : null)
    expect(round.frame(3000, null)).toMatchObject({
      phase: 'done',
      row: { passed: pass, scoringVersion: 2 },
    })
  }
})
test('missing middle and short separated quiet periods are not a stable note or a long pause', () => {
  const h = new Hold(440, 25)
  for (let t = 0; t <= 3000; t += 20) {
    const quiet = (t >= 1200 && t < 1260) || (t >= 1340 && t < 1400)
    const missing = t >= 1000 && t < 2000
    h.push(t, missing ? null : 440, quiet ? 'quiet' : missing ? 'unclear' : 'voiced')
  }
  expect(h.trace.report().pauseMs).toBe(0)
  expect(feedback(h.trace.report(), 25)).toContain('中段信号不足')
})
test.each([true, false])('blowing prompts survive resume and never accept a click, topD=%s', (topD) => {
  const questions = pool(
    'harp-hold',
    Array.from({ length: 12 }, (_, i) => i + 1),
    { ...settings, topD },
  )
  expect(new Set(questions.map(key)).size).toBe(48)
  const r = newRound(questions)
  expect(restoreRound(JSON.stringify(r))).toEqual(r)
  expect(() => grade(questions[0], 0)).toThrow()
})
test.each([44100, 48000])(
  'highest selectable piano notes have a measurable target and resume at %i Hz',
  (rate) => {
    for (let m = 98; m <= 108; m++) {
      const task = pitchTask(settings, 'piano', m)
      expect(readBookmark(JSON.stringify({ task, sessionId: 'p' }))?.task).toEqual(task)
      const hz = reference(m, 440)
      const data = Float32Array.from(
        { length: 4096 },
        (_, i) => Math.sin((i * 2 * Math.PI * hz) / rate) * 0.2,
      )
      const f = createDetector(4096, rate)(data, 0)
      expect(Math.abs(1200 * Math.log2((f.hz ?? 0) / hz))).toBeLessThan(10)
    }
  },
)
