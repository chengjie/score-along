import { describeRhythm } from '../src/learning/describeRhythm'
import { expect, test } from 'vitest'
import { categories, lookupNote, lookupTerms, tonicName } from '../src/learning/encyclopedia'
import type { Step } from '../src/learning/score'

const source: Step = {
  bar: '7',
  start: 14,
  length: 1.5,
  offset: 0,
  midi: 70,
  name: 'B♭4',
  unit: 0.5,
  fifths: -1,
  beats: 6,
  tieIn: false,
  tieOut: true,
  slur: '',
  clef: 'bass',
}

test('a score lookup preserves spelling, clef, note length, and denominator without reprinting a chord', () => {
  const original = { ...source, chord: [64] }
  const note = lookupNote(70, 5, original)
  expect(note.step.name).toBe('B♭4')
  expect(note.fixed).toBe('Si♭')
  expect(note.movable).toBe('Fa')
  expect(note.clef).toBe('低音谱表')
  expect(note.figure).toMatchObject({ digit: '4', accidental: '', oct: 0, bars: 0, dots: 1 })
  expect(note.context?.items).toEqual([
    '第 7 小节',
    '6/8 拍',
    '附点四分音符',
    '按八分音符计 3 拍',
    '保持到下一音',
  ])
  expect(note.step.chord).toBeUndefined()
  expect(note.step.tieOut).toBe(false)
  expect(original.chord).toEqual([64])
  expect(original.tieOut).toBe(true)
  expect(lookupNote(69, 5, source).context).toBeUndefined()
  expect(lookupNote(70, 0, source).figure).toMatchObject({ digit: '7', accidental: '♭' })
})
test('manual lookup spells notes in the selected key and respects score enharmonics', () => {
  expect(lookupNote(61, 8).step.name).toBe('D♭4')
  expect(lookupNote(61, 8).figure).toMatchObject({ digit: '4', accidental: '', oct: -1 })
  for (let fifths = -7; fifths <= 7; fifths++) {
    const tonic = (fifths * 7 + 120) % 12
    const name = tonicName(tonic, { ...source, fifths }) + '4'
    const midi = fifths === -7 ? 59 : tonic + 60
    const note = lookupNote(midi, tonic, { ...source, name, midi, fifths })
    expect(note.step.fifths).toBe(fifths)
    expect(note.figure).toMatchObject({ digit: '1', accidental: '', oct: 0 })
    expect(note.movable).toBe('Do')
  }
})
test('triplet beat counts are derived from elapsed time rather than the nominal note length', () => {
  const note = lookupNote(70, 5, {
    ...source,
    length: 1 / 3,
    tuplet: 3,
    unit: 1,
    beats: 4,
    tieOut: false,
  })
  expect(note.context?.items).toContain('按四分音符计 1/3 拍')
  expect(note.context?.items).toContain('八分音符三连音')
  expect(note.context?.topic).toBe('三连音')
  expect(note.figure).toMatchObject({ bars: 1, dots: 0 })
})
test('reference search works across sections, with symbols, exact and normalized terms first', () => {
  const all = categories.flatMap((group) => lookupTerms(' ', group))
  expect(new Set(all.map((e) => e.title)).size).toBe(all.length)
  for (const item of all) {
    expect(lookupTerms(item.title)[0]).toEqual(item)
    expect(item.detail).not.toMatch(/测验|自测|答题|解锁|计划|任务|试用|复习|成绩|记录/)
  }
  expect(lookupTerms(' # ')[0].title).toMatch(/升号/)
  expect(lookupTerms('ＢＰＭ')[0].title).toMatch(/速度/)
  expect(lookupTerms('推 键', '节奏')[0].group).toBe('口琴技巧')
  expect(lookupTerms('附点')[0].title).toMatch(/^附点/)
  expect(lookupTerms('无匹配')).toEqual([])
})
test('rest descriptions distinguish entire measures from smaller counts', () => {
  const rest = { ...source, midi: null, tieOut: false, length: 3 }
  const result = describeRhythm(rest)
  expect(result.items).toEqual(['第 7 小节', '6/8 拍', '整小节休止', '按八分音符计 6 拍'])
  expect(result.topic).toBe('休止符')
  expect(describeRhythm({ ...rest, length: 0.5 }).items).toContain('八分休止符')
  expect(describeRhythm({ ...rest, length: 0.75 }).items).toContain('附点八分休止符')
})
