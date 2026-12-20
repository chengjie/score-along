import { describe, expect, test } from 'vitest'
import { holes, harp } from '../src/music'
import {
  newRound,
  restoreRound,
  position,
  cell,
  prompt,
  choices,
  grade,
  sample,
  pool,
  key,
  attempt,
  mistakes,
  heatmap,
  answerText,
  rule,
} from '../src/learning/harpDrills'
import { progress } from '../src/learning/progress'
import { PracticeRound, lessonTask } from '../src/learning/session'

const prefs = { a4: 442, tolerance: 15, topD: false }
const reed = { hole: 4, slide: false, draw: false }
describe.each([false, true])('C solo · topD %s', (topD) => {
  const settings = { ...prefs, topD }
  test('all 48 positions, both slide states, all 48 proposed fingerings per note', () => {
    for (let i = 0; i < 48; i++) {
      const r = position(i)
      expect(cell(r)).toBe(i)
      const q = prompt(settings, 'harp-note', r)
      const opts = choices(q)
      expect(new Set(opts).size).toBe(4)
      expect(opts.filter((n) => grade(q, n).passed)).toEqual([q.target])
      const slide = prompt(settings, 'harp-slide', r)
      expect(grade(slide, Number(r.slide)).passed).toBe(true)
      expect(grade(slide, Number(!r.slide)).passed).toBe(false)
      const find = prompt(settings, 'harp-find', r)
      const strict = prompt(settings, r.slide ? 'harp-find-in' : 'harp-find-out', r)
      for (let j = 0; j < 48; j++) {
        const candidate = position(j)
        const same = harp(candidate, topD) === q.target
        expect(grade(find, j).passed).toBe(same)
        expect(grade(strict, j).passed).toBe(same && candidate.slide === r.slide)
      }
    }
  })
  test('explicit C5 routes distinguish unrestricted and slide-only prompts', () => {
    const q = prompt(settings, 'harp-find', reed)
    const strict = prompt(settings, 'harp-find-in', position(39))
    expect(q.target).toBe(72)
    expect([3, 4, 39].map((i) => grade(q, i).passed)).toEqual([true, true, true])
    expect([3, 4, 39].map((i) => grade(strict, i).passed)).toEqual([false, false, true])
    expect(rule(strict.skill)).toContain('必须按下')
    expect(answerText(strict)).toBe('4 孔 · 吸气 · 按下推键')
    expect(grade(q, 7).passed).toBe(false)
  })
  test('range, repeated cycles and distinct pitches', () => {
    expect(pool('harp-slide', holes, settings)).toHaveLength(48)
    expect(pool('harp-note', [], settings)).toEqual([])
    const set = pool('harp-find', [4, 5], settings)
    expect(set.filter((q) => q.target === 72)).toHaveLength(1)
    const single = pool('harp-find-out', [12], settings)
    const seq = sample(single, 20, () => 0.2)
    expect(seq).toHaveLength(20)
    expect(
      seq.every((q, i) => q.reed.hole === 12 && !q.reed.slide && (!i || key(seq[i - 1]!) !== key(q))),
    ).toBe(true)
    expect(sample([], 5)).toEqual([])
  })
})
test('latest answer resolves mistakes without erasing history or other tuning', () => {
  const q = prompt(prefs, 'harp-note', position(47))
  const q2 = prompt({ ...prefs, topD: true }, 'harp-note', position(47))
  expect([q.target, q2.target]).toEqual([96, 98])
  const miss = attempt(
    newRound([q]),
    choices(q).find((n) => n !== q.target)!,
  )
  const miss2 = attempt(
    newRound([q2]),
    choices(q2).find((n) => n !== q2.target)!,
  )
  const hit = attempt(newRound([miss]), 96)
  expect(mistakes([miss2, miss, miss])).toEqual([miss2, miss])
  expect(mistakes([hit, miss2, miss])).toEqual([miss2])
  expect(heatmap([hit, miss2, miss], false)[47]).toEqual({ hits: 1, total: 2 })
  expect(heatmap([hit, miss2, miss], true)[47]).toEqual({ hits: 0, total: 1 })
  expect(newRound([miss]).questions).toEqual([q])
})
test('correct alternate receives credit, other quizzes do not affect the map', () => {
  const q = prompt(prefs, 'harp-find', reed)
  const hit = attempt(newRound([q]), 4)
  const miss = attempt(newRound([q]), 6)
  const other = new PracticeRound()
  other.begin(lessonTask(prefs, 0))
  const cells = heatmap([hit, miss, other.choose(1)!], false)
  expect(cells[3]).toEqual({ hits: 0, total: 1 })
  expect(cells[4]).toEqual({ hits: 1, total: 1 })
  expect(cells.reduce((n, c) => n + c.total, 0)).toBe(2)
  expect(progress([hit, hit, hit], hit.time + 86400000).due).toEqual([key(q)])
})
test('stable IDs across reload, new IDs on retry, malformed input rejected', () => {
  const round = newRound(pool('harp-note', [12], prefs))
  const raw = JSON.stringify(round)
  const copy = restoreRound(raw)!
  expect(copy).toEqual(round)
  expect(attempt(copy, copy.questions[0]!.target).id).toBe(
    attempt(round, round.questions[0]!.target).id,
  )
  expect(newRound(copy.questions).id).not.toBe(round.id)
  expect(restoreRound('{}')).toBeNull()
  expect(restoreRound(JSON.stringify({ ...copy, index: 4 }))).toBeNull()
  expect(restoreRound(raw.replace('"hole":12', '"hole":0'))).toBeNull()
  expect(() => attempt({ ...copy, ended: true }, 0)).toThrow()
  for (const [skill, bad] of [
    ['harp-slide', 2],
    ['harp-find', 48],
    ['harp-note', -1],
  ] as const)
    expect(() => grade(prompt(prefs, skill, reed), bad)).toThrow()
})
