import { expect, test } from 'vitest'
import { flatten, layout, spliceDraft, toXml } from '../src/learning/editor'
import { reviseScore } from '../src/learning/scoreRevision'
import { writtenPitch, advance, pitch, atBeat, type Step } from '../src/learning/score'
test('tempo change preserves beat and fractional loop overshoot', () => {
  const pos = advance(1, 500, 60, 1, 4, true)
  expect(advance(pos, 500, 120, 1, 4, true)).toBe(2.5)
  expect(advance(3.5, 500, 120, 1, 4, true)).toBe(1.5)
  expect(advance(3.5, 500, 120, 1, 4, false)).toBe(4)
  expect(atBeat([{ start: 0 }, { start: 0.25 }, { start: 2 }] as Step[], 0.25)).toBe(1)
})
test('written accidentals preserve spelling even with equivalent fingering', () => {
  expect(pitch('D', -1, 4)).toEqual({ midi: 61, name: 'D♭4' })
  expect(pitch('C', 1, 4).midi).toBe(61)
  expect(() => pitch('G', 0.5, 4)).toThrow()
})
test('an exclusive selection end never invents another beat', async () => {
  const { beatNumber } = await import('../src/learning/score')
  const s = { start: 3, length: 2, offset: 1, unit: 0.5 } as Step
  expect(beatNumber(s, 3)).toBe(3)
  expect(beatNumber(s, 4.99999)).toBe(6)
  expect(beatNumber(s, 5)).toBe(6)
})

test('keeps original staff spelling and clef in the editor, invalidates stale spellings on transposition', () => {
  const source = [
    {
      ...layout([{ midi: 49, length: 1, chord: [58] }], 4, 0)[0],
      name: 'D♭3',
      chordNames: ['B♭3'],
      clef: 'bass' as const,
    },
  ]
  const draft = flatten(source)
  const copy = layout(draft, 4, 0)
  expect(copy[0]).toMatchObject({ name: 'D♭3', chordNames: ['B♭3'], clef: 'bass' })
  const xml = toXml(copy, 80)
  expect(xml).toContain('<clef><sign>F</sign><line>4</line></clef>')
  expect(xml).toContain('<step>D</step><alter>-1</alter>')
  expect(xml).toContain('<step>B</step><alter>-1</alter>')
  const moved = layout(draft, 4, 1)
  expect(moved[0]).toMatchObject({ name: 'D3', clef: 'bass', chord: [59] })
  expect(toXml(moved, 80)).not.toContain('<alter>-1</alter>')
})
test('reads double accidentals, explicit naturals and the whole MIDI range', () => {
  expect(writtenPitch(64, 'F♭4')).toMatchObject({ step: 'F', alter: -1 })
  expect(writtenPitch(60, 'B♯3')).toMatchObject({ step: 'B', alter: 1, octave: 3 })
  expect(writtenPitch(60, 'D𝄫4')).toMatchObject({ step: 'D', alter: -2 })
  expect(writtenPitch(62, 'C𝄪4')).toMatchObject({ step: 'C', alter: 2 })
  expect(writtenPitch(64, 'E♮4')).toMatchObject({ step: 'E', alter: 0, explicit: true })
  for (let n = 0; n <= 127; n++) {
    const { step, alter, octave } = writtenPitch(n)
    expect(pitch(step, alter, octave).midi).toBe(n)
  }
})

// Isolated notation checks on a single calibration pitch.
const c4 = { midi: 60, length: 1 }
test('副本保留小节内和弱起小节末的延音线，普通跨小节长音仍可合并编辑', () => {
  const steps = layout([c4, { ...c4, tieIn: true }], 4, 0)
  for (const offset of [1, 0]) {
    const draft = flatten([steps[0], { ...steps[1], offset, bar: offset ? '1' : '2' }])
    expect(layout(draft, 4, 0).map((s) => [s.tieIn, s.tieOut])).toEqual([
      [false, true],
      [true, false],
    ])
  }
  expect(flatten(layout([{ ...c4, length: 5 }], 4, 0))).toEqual([{ ...c4, length: 5 }])
})

test('载入跨小节延音的副本时，续音上的独立标注留在原来的拍点', () => {
  for (const mark of [
    { lyric: '续' },
    { tempo: 88 },
    { dynamic: 'pp' },
    { expression: 'dolce' },
    { ornament: 'turn' },
    { grace: 0 },
    { clef: 'bass' as const },
  ]) {
    const source = layout(
      [
        { ...c4, length: 4 },
        { ...c4, tieIn: true, ...mark },
      ],
      4,
      0,
    )
    const copy = layout(flatten(source), 4, 0)
    expect(copy[1]).toMatchObject({ ...mark, tieIn: true, start: 4 })
  }
})

test('延音和圆滑线重合时保留端点，共用音先结束再开始下一条圆滑线', () => {
  const source = layout(
    [
      { ...c4, length: 2, slur: '连奏起' },
      { ...c4, tieIn: true, slur: '连奏止起', fingering: 2 },
      { ...c4, slur: '连奏止' },
    ],
    2,
    0,
  )
  const copy = layout(flatten(source), 4, 0)
  expect(copy.map((s) => s.slur)).toEqual(['连奏起', '连奏止起', '连奏止'])
  expect(copy[1]).toMatchObject({ tieIn: true, fingering: 2, start: 2 })
  const xml = toXml(copy, 80)
  expect(xml).toContain('<tied type="start"/><slur type="start"/>')
  expect(xml).toContain('<tied type="stop"/><slur type="stop"/><slur type="start"/>')
  expect(xml.match(/<slur /g)).toHaveLength(4)
})

test('重排拆分圆滑线起止音，共用音两端各保留一条线，延音不重复圆滑记号', () => {
  const copy = layout(
    [
      { ...c4, length: 3, slur: '连奏起' },
      { ...c4, length: 2, slur: '连奏止起' },
      { ...c4, length: 2, slur: '连奏止' },
    ],
    2,
    0,
  )
  expect(copy.map((s) => s.slur)).toEqual(['连奏起', '连奏', '连奏止', '连奏起', '连奏', '连奏止'])
  expect(copy.map((s) => s.tieIn)).toEqual([false, true, false, true, false, true])
  expect(toXml(copy, 80).match(/<slur /g)).toHaveLength(4)
})

test('原谱和副本把音符改成休止时都截断圆滑线，保留两侧可演奏的片段', () => {
  const marks = ['连奏起', '连奏', '连奏', '连奏', '连奏止']
  const draft = marks.map((slur) => ({ ...c4, slur }))
  const source = layout(draft, 4, 0)
  const rest = { midi: null, length: 1 }
  for (const i of [0, 1, 2, 3, 4]) {
    const { steps } = reviseScore(source, new Map([[i, rest]]))
    const copy = layout(spliceDraft(draft, i, 1, rest), 4, 0)
    expect(steps.map((s) => s.slur)).toEqual(copy.map((s) => s.slur))
    expect(steps[i].slur).toBe('')
  }
  const split = reviseScore(source, new Map([[2, rest]])).steps
  expect(split.map((s) => s.slur)).toEqual(['连奏起', '连奏止', '', '连奏起', '连奏止'])
  expect(source.map((s) => s.slur)).toEqual(marks)
})

test('副本插删和替换只更新相邻连线，不修改撤销记录', () => {
  const draft = [
    { ...c4, slur: '连奏起' },
    { ...c4, slur: '连奏止起', tieIn: true },
    { ...c4, slur: '连奏止' },
  ]
  const changed = spliceDraft(draft, 1, 1, { ...c4, length: 2 })
  expect(changed[1]).toMatchObject({ slur: '连奏止起', tieIn: true, length: 2 })
  const inserted = spliceDraft(draft, 1, 0, c4)
  expect(inserted[1].slur).toBe('连奏')
  expect(inserted[2].tieIn).toBeUndefined()
  const shortened = spliceDraft(draft, 0, 1)
  expect(shortened.map((d) => d.slur)).toEqual(['连奏起', '连奏止'])
  expect(shortened[0].tieIn).toBeUndefined()
  expect(spliceDraft(draft, 1, 1).every((d) => !d.slur)).toBe(true)
  const rest = spliceDraft(draft, 1, 0, { midi: null, length: 1 })
  expect(rest.map((d) => d.slur)).toEqual([undefined, undefined, '连奏起', '连奏止'])
  expect(rest[2].tieIn).toBeUndefined()
  expect(draft[1]).toMatchObject({ slur: '连奏止起', tieIn: true, length: 1 })
})
