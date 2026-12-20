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
