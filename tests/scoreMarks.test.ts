import { test, expect } from 'vitest'
import { encode, decode } from '../src/learning/archive'
import { flatten, layout, toXml } from '../src/learning/editor'
import { harmonyXML, transposeHarmony, validFinger, validHarmony } from '../src/learning/scoreMarks'
import type { Sheet } from '../src/learning/scoreFiles'
import { shiftedSteps } from '../src/learning/vocalSession'

// Isolated annotation tests on the existing C4 calibration input. No playback.
const sample = { midi: 60, length: 1, fingering: 1, harmony: 'C' }

test('only explicit MusicXML symbols and integer digits can be exported', () => {
  expect(harmonyXML('D♭m7/A♭', -3)).toBe(
    '<harmony><root><root-step>D</root-step><root-alter>-1</root-alter></root><kind>minor-seventh</kind>' +
      '<bass><bass-step>A</bass-step><bass-alter>-1</bass-alter></bass><offset>-3</offset></harmony>',
  )
  for (const invalid of ['', 'Q', 'C#', 'G7/b', 'C</kind>', 'Am\n', 'C7sus4', '__proto__']) {
    expect(validHarmony(invalid)).toBe(false)
    expect(harmonyXML(invalid)).toBe('')
    expect(transposeHarmony(invalid, 1)).toBeUndefined()
  }
  for (const n of [1, 2, 3, 4, 5]) expect(validFinger(n)).toBe(true)
  for (const n of [0, 6, 1.5, '3', NaN, null]) expect(validFinger(n)).toBe(false)
})

test('a printed harmony is distinct from the additional chord pitches and never inferred', () => {
  const [note] = layout([{ ...sample, ornament: 'turn', chord: [64, 67] }], 4, 0)
  const xml = toXml([note], 80)
  expect(xml.match(/<fingering>/g)).toHaveLength(1)
  expect(xml.match(/<harmony>/g)).toHaveLength(1)
  expect(xml.match(/<chord\/>/g)).toHaveLength(2)
  expect(xml).toContain('<ornaments><turn/></ornaments><technical><fingering>1</fingering></technical>')
  expect(toXml([{ ...note, harmony: undefined }], 80)).not.toContain('<harmony>')
  expect(toXml([{ ...note, fingering: 6, harmony: '<inject/>' }], 80)).not.toMatch(/fingering|inject/)
  expect(layout([sample], 4, 0)[0].chord).toBeUndefined()
})

test('editor and vocal transpositions move printed roots and slash bass together', () => {
  const source = { ...sample, harmony: 'D♭m7/A♭' }
  const data = layout([source], 4, 0)
  const draft = flatten(data)
  expect(layout(draft, 4, 0)[0]).toMatchObject(source)
  expect(layout(draft, 4, -12)[0]).toMatchObject({ harmony: 'D♭m7/A♭', fingering: 1 })
  expect(layout(draft, 4, 2, -3)[0].harmony).toBe('E♭m7/B♭')
  expect(layout(draft, 4, 2, 2)[0].harmony).toBe('D♯m7/A♯')
  expect(layout(draft, 4, 2, 2)[0].fingering).toBeUndefined()
  expect(shiftedSteps(data, -11)[0].harmony).toBe('Dm7/A')
  expect(shiftedSteps(data, -11)[0].fingering).toBeUndefined()
  expect(data[0]).toMatchObject(source)
})

test('new ties do not repeat marks and the editor retains explicit changes on a tied continuation', () => {
  const hold = layout([{ ...sample, length: 3 }], 2, 0)
  expect(hold[1].harmony).toBeUndefined()
  expect(hold[1].fingering).toBeUndefined()
  hold[1].fingering = 2
  hold[1].harmony = 'C'
  const draft = flatten(hold)
  expect(draft).toHaveLength(1)
  const moved = layout(draft, 4, 0)
  expect(moved[0]).toMatchObject({ fingering: 1, tieOut: true, length: 2 })
  expect(moved[1]).toMatchObject({ fingering: 2, tieIn: true, start: 2, harmony: 'C' })
})

test('an archive accepts legacy sheets and checks annotations recursively in every part', async () => {
  const [note] = layout([sample], 4, 0)
  const sheet: Sheet = {
    id: 'x',
    kind: 'sheet',
    time: 1,
    name: 'test',
    star: false,
    bpm: 80,
    category: '',
    marks: [],
    steps: [note],
  }
  const archive = (item: Sheet) =>
    encode({
      core: {
        version: 1,
        attempts: [],
        preferences: {
          a4: 440,
          topD: false,
          tolerance: 25,
          low: 48,
          high: 72,
          minutes: 5,
          tone: 'auto',
          dynamics: 'normal',
        },
      },
      items: [item],
      banks: [],
      local: {},
    })
  const mark = { name: 'saved', left: 0, right: 0, bpm: 80, loop: true }
  const updated = { ...mark, repeatCount: 5, restSeconds: 2 }
  for (const bookmark of [mark, updated, { ...updated, difficult: true, memo: '难'.repeat(180) }]) {
    const data = { ...sheet, marks: [bookmark] }
    expect((await decode(archive(data))).items).toEqual([data])
  }
  for (const bad of [
    { repeatCount: -1 },
    { restSeconds: 60 },
    { memo: 'a'.repeat(181) },
    { memo: 5 },
    { difficult: 1 },
  ]) {
    await expect(
      decode(archive({ ...sheet, marks: [{ ...mark, ...bad } as unknown as Sheet['marks'][number]] })),
    ).rejects.toThrow()
  }
  const old = { ...note, harmony: undefined, fingering: undefined }
  expect((await decode(archive(sheet))).items).toEqual([sheet])
  await expect(decode(archive({ ...sheet, steps: [old] }))).resolves.toBeDefined()
  for (const change of [{ harmony: '<tag/>' }, { fingering: 6 }, { midi: null }]) {
    const invalid = { ...note, ...change }
    const part = { name: 'x', bpm: 80, steps: [invalid] }
    await expect(decode(archive({ ...sheet, steps: [invalid] }))).rejects.toThrow()
    await expect(decode(archive({ ...sheet, parts: [part] }))).rejects.toThrow()
  }
})
