import { expect, it } from 'vitest'
import { makeSteps, phrase, scaleSheet } from '../src/learning/phrasing'
import { suggested } from '../src/learning/scoreFiles'
import { harp } from '../src/music'
it('maps twelve major and minor scales in both octaves and both layouts', () => {
  for (let i = 60; i < 84; i++)
    for (const m of [false, true])
      for (const down of [false, true])
        for (const top of [false, true]) {
          const s = scaleSheet(i, m, down)
          expect(suggested(s.steps, top).map((r) => harp(r!, top))).toEqual(s.steps.map((s) => s.midi))
        }
})
it('honors locked routes, flags long phrases and resets at breaths', () => {
  const s = makeSteps([
    [72, 2],
    [72, 2],
    [72, 2],
  ])
  const r = suggested(s, false, { 1: '5-0-0' })
  expect(r[1]?.hole).toBe(5)
  expect(phrase(s, r, 60, [], 4)[1]).toContain('连续用气')
  expect(phrase(s, r, 60, [1], 4)[1]).toContain('换气后')
  const changed = [
    { hole: 1, draw: false, slide: false },
    { hole: 5, draw: false, slide: true },
    { hole: 1, draw: true, slide: false },
  ]
  const messages = phrase(s, changed, 60, [], 4)
  expect(messages[0]).toBe('')
  expect(messages[1]).toContain('连续用气')
  expect(messages.join('')).not.toMatch(/吹|吸|孔|推键|指法/)
})

it('选段内换气与单独截取该段一致，忽略前后标记和先前累计气息', () => {
  const steps = makeSteps([
    [72, 2],
    [72, 2],
    [72, 2],
    [null, 1],
    [74, 3],
  ])
  const routes = suggested(steps, false)
  const actual = phrase(steps, routes, 60, [0, 2, 4], 3, { left: 1, right: 3 })
  expect(actual).toEqual(phrase(steps.slice(1, 4), routes.slice(1, 4), 60, [1], 3))
  expect(actual).toEqual(['', '换气后起音', '休止换气'])
})
