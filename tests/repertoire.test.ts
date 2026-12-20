import { expect, it } from 'vitest'
import { catalog, edition, segments, pitchRange } from '../src/learning/repertoire'
import { suggested } from '../src/learning/scoreFiles'
it('partitions each practice edition without missing bars or out of range pitches', () => {
  for (const c of catalog) {
    const s = edition(c)
    expect(suggested(s.steps, false).every(Boolean)).toBe(true)
    expect(segments(s, 1).length).toBe(c.music.split('|').length)
    expect(segments(s).reduce((sum, p) => sum + p.right - p.left + 1, 0)).toBe(s.steps.length)
    expect(pitchRange(s)).toMatch(/. – ./)
  }
})
import { study, stages } from '../src/learning/repertoire'
it('covers six levels with aligned lesson material and full bars', () => {
  expect(new Set(catalog.map((c) => c.grade))).toEqual(new Set(stages))
  for (const c of catalog) {
    expect(study[c.id].every(Boolean)).toBe(true)
    expect(
      c.music
        .split('|')
        .map((b) => b.split(' ').reduce((a, t) => a + Number(t.split(':')[1] ?? 1), 0))
        .every((x) => x === c.meter),
    ).toBe(true)
  }
})
