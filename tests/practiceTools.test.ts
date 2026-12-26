import { expect, test } from 'vitest'
import { inspect } from '../src/learning/analysis'
import { makeSteps } from '../src/learning/phrasing'
import { practicePhrases } from '../src/learning/practicePhrases'
import { breathHints, drillTempo, practiceHints, practicePlan } from '../src/learning/practiceTools'
import { suggested } from '../src/learning/scoreFiles'

const range = (left: number, right = left) => ({ left, right })
const uniform = (count: number, midi = 60) => makeSteps(Array.from({ length: count }, () => [midi, 1]))

test('a jump at the selection boundary keeps global indices and joins both phrases', () => {
  const steps = uniform(16)
  for (const s of steps.slice(8)) {
    s.midi = 67
    s.name = 'G4'
  }
  const before = structuredClone(steps)
  const analysis = inspect(steps)
  const scope = range(8, 15)
  const leaps = practiceHints(steps, scope, analysis).filter((h) => h.kind === 'leap')
  expect(leaps).toMatchObject([{ left: 7, right: 8, crossing: true, title: '上行大跳' }])
  expect(leaps[0].detail).toContain('第 2 小节第 4 拍')
  expect(practiceHints(steps, range(9, 15), analysis).some((h) => h.kind === 'leap')).toBe(false)
  expect(practicePlan(steps, leaps[0], scope)).toEqual({
    target: range(7, 8),
    local: range(6, 9),
    whole: range(0, 15),
    outside: true,
  })
  expect(practicePlan(steps, range(8, 7), range(0, 15))?.outside).toBe(false)
  expect(steps).toEqual(before)
})

test('motifs retain their counterparts even outside the selection', () => {
  const steps = makeSteps([
    [60, 1],
    [62, 1],
    [61, 1],
    [64, 1],
    [null, 4],
    [65, 1],
    [67, 1],
    [66, 1],
    [69, 1],
  ])
  expect(practiceHints(steps, range(5, 8)).filter((h) => h.kind === 'motif')).toMatchObject([
    { left: 5, right: 8, related: [range(0, 3)], crossing: false },
  ])
})

test('ties count as one attack and repeated pitches still get re-attack practice', () => {
  const steps = uniform(8)
  steps[3].tieOut = steps[4].tieIn = true
  const hints = practiceHints(steps, range(3, 4))
  expect(hints.filter((h) => h.kind === 'repeat').map((h) => [h.left, h.right])).toEqual([
    [2, 4],
    [3, 5],
  ])
  expect(hints.find((h) => h.title === '长音保持')?.detail).toContain('2 拍')
  expect(practicePlan(steps, range(4), range(4, 7))?.target).toEqual(range(3, 4))
  steps[1].slur = '连奏起'
  steps[2].slur = '连奏'
  steps[3].slur = '连奏止'
  expect(practicePlan(steps, range(4), range(0, 7))?.local).toEqual(range(1, 5))
})

test('exact segments return to their own phrase and isolated rests still include a cue', () => {
  const steps = uniform(24)
  const scope = range(0, 23)
  expect(practicePlan(steps, range(8, 15), scope, undefined, false)).toMatchObject({
    local: range(8, 15),
    whole: range(8, 15),
  })
  steps[3].midi = null
  expect(practicePlan(steps, range(3), scope, undefined, false)?.local).toEqual(range(2, 4))
})

test('local context counts real beats across a meter change, not note slots', () => {
  const steps = makeSteps([
    [60, 3],
    [61, 0.5],
    [62, 0.5],
    [63, 0.5],
    [64, 0.25],
    [65, 0.25],
    [66, 2],
  ])
  for (const s of steps.slice(3)) {
    s.unit = 0.5
    s.beats = 6
  }
  const plan = practicePlan(steps, range(3), range(0, 6))
  expect(plan?.local).toEqual(range(1, 5))
  const splits = practiceHints(steps, range(0, 6)).filter((h) => h.title === '拍内细分')
  expect(splits.map((h) => [h.left, h.right])).toEqual([
    [1, 2],
    [4, 5],
  ])
  expect(splits[1].detail).toContain('第 2 小节第 2 拍')
})

test('triplets form one beat and short pickups keep the original beat number', () => {
  const steps = makeSteps([
    [60, 1 / 3],
    [61, 1 / 3],
    [62, 1 / 3],
    [63, 1],
  ])
  for (const s of steps.slice(0, 3)) s.tuplet = 3
  steps[3].bar = '2'
  steps[3].offset = 0
  const hints = practiceHints(steps, range(0, 3))
  expect(hints).toMatchObject([{ title: '三连音', left: 0, right: 2 }])
  expect(hints[0].detail).toContain('第 1 小节第 4 拍')
})

test('a rest keeps the release and the next onset, even from a rest-only selection', () => {
  const steps = makeSteps([
    [60, 1],
    [null, 1],
    [null, 2],
    [61, 1],
    [62, 1],
  ])
  expect(practicePlan(steps, range(2), range(1, 2))).toMatchObject({
    target: range(1, 2),
    local: range(0, 3),
    outside: true,
  })
  expect(practiceHints(steps, range(3)).filter((h) => h.kind === 'rest')).toMatchObject([
    { left: 1, right: 3, crossing: true },
  ])
  expect(practicePlan(makeSteps([[null, 1]]), range(0), range(0))).toBeUndefined()
  expect(practicePlan([], range(0), range(0))).toBeUndefined()
})

test('phrase return respects custom breaths and explicit practice limits', () => {
  const steps = uniform(16)
  const phrases = practicePhrases(steps, [5])
  expect(practicePlan(steps, range(7), range(3, 10), phrases)).toEqual({
    target: range(7),
    local: range(6, 8),
    whole: range(5, 10),
    outside: false,
  })
  expect(practicePlan(steps, range(7), range(6, 7), phrases)?.local).toEqual(range(6, 7))
})

test('starting tempo depends on the entry point and never accelerates a slow selection', () => {
  expect(drillTempo(120, 60)).toBe(60)
  expect(drillTempo(120, 120)).toBe(90)
  expect(drillTempo(96, 108, 'bookmark')).toBe(108)
  expect(drillTempo(120, 96, 'score', 80)).toBe(60)
  expect(drillTempo(120, 45, 'score', 80)).toBe(45)
  expect(drillTempo(32, 32)).toBe(30)
  expect(drillTempo(300, 300)).toBe(200)
})

test('breath pressure is recomputed at the practice tempo, merging warnings only inside the selection', () => {
  const steps = uniform(6, 64),
    routes = suggested(steps, false)
  expect(breathHints(steps, routes, 96, [], 4, range(0, 5))).toEqual([])
  expect(breathHints(steps, routes, 72, [], 4, range(0, 5))).toMatchObject([
    { left: 0, right: 5, seconds: 5 },
  ])
  expect(breathHints(steps, routes, 72, [], 4, range(2, 5))).toEqual([])
  expect(breathHints(steps, routes, 72, [4], 4, range(0, 5))).toEqual([
    { left: 4, right: 4, detail: '换气后起音' },
  ])
  expect(breathHints(steps, routes, 60, [1], 4, range(1, 5))).toMatchObject([
    { left: 1, right: 5, seconds: 5, detail: expect.stringMatching(/换气后起音.*5.0 秒/) },
  ])
})

test('direction, rests, manual breaths and unavailable final reeds break a run, slide changes alone do not', () => {
  const steps = makeSteps([
    [60, 1],
    [61, 1],
    [62, 1],
    [63, 1],
    [null, 1],
    [98, 1],
    [98, 1],
  ])
  for (const topD of [false, true]) {
    const hints = breathHints(steps, suggested(steps, topD), 60, [], 2, range(0, 6))
    expect(hints.slice(0, 3)).toMatchObject([
      { left: 0, right: 1, seconds: 2 },
      { left: 2, right: 3, seconds: 2 },
      { left: 4, right: 4, detail: '休止换气' },
    ])
    expect(hints.slice(3)).toMatchObject(topD ? [{ left: 5, right: 6, seconds: 2 }] : [])
  }
})
