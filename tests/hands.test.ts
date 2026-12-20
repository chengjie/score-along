import { it, expect } from 'vitest'
import { hands, velocityReport, tabScale } from '../src/learning/hands'
import { layout, flatten, toXml, readNumbers, pdfNumbers } from '../src/learning/editor'
it('shows independent fingering, velocities and fret positions', () => {
  const h = hands('双手', false)
  expect(h[3]).toMatchObject({ notes: [53, 65], left: 2, right: 1 })
  expect(hands('双手', true)).toEqual([...h].reverse())
  expect(velocityReport([40, 80], 1)).toContain('60')
  for (const tuning of ['dropD', 'openG', 'standard'] as const)
    for (let r = 48; r < 60; r++) expect(tabScale(tuning, r, true).every(Boolean)).toBe(true)
})
it('types, transposes, ties and exports a sustained tone', () => {
  const notes = readNumbers("1':5 0", 60)
  const score = layout(notes, 4, 2)
  expect(score[0].tieOut).toBe(true)
  expect(score[1].tieIn).toBe(true)
  expect(flatten(score)[0]).toEqual({ midi: 74, length: 5 })
  expect(toXml(score, 80)).toContain('<step>D</step>')
  expect(pdfNumbers('Page 2\n1 - - - |')).toBe('1 - - - |')
  expect(() => layout([{ midi: 127, length: 1 }], 4, 2)).toThrow()
  expect(() => readNumbers('7:-2', 60)).toThrow()
})
