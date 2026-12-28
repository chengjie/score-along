import { expect, test } from 'vitest'
import { decode, encode } from '../src/learning/archive'
import { compare, targets, type PerformanceRow } from '../src/learning/follow'
import { makeSteps } from '../src/learning/phrasing'
import { scoreVersion, validPracticeReview, type PracticeReview } from '../src/learning/practiceReview'
import { recordingSteps } from '../src/learning/review'
import { mismatch } from '../src/learning/reviewAnalysis'
import type { Sheet } from '../src/learning/scoreFiles'
import { canStore, put, saveGroup } from '../src/learning/shelf'
import { makeTape } from '../src/learning/tape'

const sheet: Sheet = {
  kind: 'sheet',
  id: 'review-fixture',
  name: '测试',
  time: 1,
  star: false,
  category: '',
  marks: [],
  bpm: 72.5,
  steps: makeSteps([
    [null, 1],
    [60, 1],
    [60, 1],
    [null, 1],
    [63, 1],
    [62, 1],
  ]),
  parts: [{ name: '声部 2', bpm: 72.5, steps: makeSteps([[63, 1]]) }],
}
sheet.steps[1].tieOut = sheet.steps[2].tieIn = true

async function recorded(): Promise<PracticeReview> {
  const { notes, score } = compare(sheet.steps, 1, 5, sheet.bpm, 25, [
    { begin: 0, end: 1600, ms: 1600, midi: 60 },
    { begin: 1880, end: 2010, ms: 130, midi: 68 },
    { begin: 3300, end: 4100, ms: 800, midi: 61.7 },
  ])
  return {
    id: crypto.randomUUID(),
    kind: 'practiceReview',
    time: 5,
    sheet: sheet.id,
    version: await scoreVersion(sheet),
    instrument: 'harmonica',
    mode: '标准跟谱',
    left: 1,
    right: 5,
    bpm: sheet.bpm,
    a4: 442,
    tolerance: 25,
    topD: true,
    score,
    notes,
  }
}

function archive(...items: Parameters<typeof encode>[0]['items']) {
  return encode({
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
    items,
    banks: [],
    local: {},
  })
}

test('曲谱版本只跟随谱面和声部变化，个人标记与标题不影响版本', async () => {
  const initial = await scoreVersion(sheet)
  expect(initial).toMatch(/^[a-f0-9]{64}$/)
  const copy: Sheet = {
    ...structuredClone(sheet),
    name: '重命名',
    time: 99,
    star: true,
    category: '新分类',
    tags: ['收藏'],
    introduction: '改写介绍不会改变评分版本',
    marks: [{ name: '重点', bpm: 55, left: 1, right: 2, loop: true }],
    breaths: [1],
    locks: { 1: 'a' },
  }
  copy.steps[1].name = '自定音名'
  expect(await scoreVersion(copy)).toBe(initial)
  for (const change of [
    { midi: 62 },
    { length: 0.5 },
    { start: 2 },
    { bar: '0' },
    { offset: 0 },
    { tieOut: false },
    { fifths: 1 },
    { chord: [67] },
    { unit: 0.5 },
    { beats: 6 },
    { slur: '连奏起' },
  ]) {
    const edited = structuredClone(sheet)
    Object.assign(edited.steps[1], change)
    expect(await scoreVersion(edited)).not.toBe(initial)
  }
  copy.parts![0].steps[0].midi = 65
  expect(await scoreVersion(copy)).not.toBe(initial)
})

test('新评分记录兼容实际跟谱结果、非整数速度、人声音区和独立保存的录音', async () => {
  const row = await recorded()
  expect(canStore(row.kind)).toBe(true)
  expect(row.notes[2].issues).toEqual(['多奏'])
  expect(row.notes[3].issues).toEqual(['漏音'])
  expect(row.notes[4].issues).toEqual(['偏低'])
  expect(validPracticeReview(row)).toBe(true)
  expect(
    validPracticeReview({
      ...row,
      instrument: 'voice',
      register: 'lower',
      transpose: -2,
      mode: '智能提速',
    }),
  ).toBe(true)
  const tape = { ...makeTape(new Int16Array(100), '模拟录音', row.bpm, sheet.id), reviewId: row.id }
  row.tape = tape.id
  expect((await decode(archive(sheet, row, tape))).items).toEqual([sheet, row, tape])
  await expect(decode(archive({ ...tape, reviewId: '' }))).rejects.toThrow()
  // A removed or expired tape does not invalidate the rest of the backup.
  expect((await decode(archive(row))).items).toEqual([row])
})

test('口琴评分与关联录音保留实奏相对谱面的总半音数，兼容原音高和原八度', async () => {
  const row = await recorded()
  const tape = { ...makeTape(new Int16Array(100), '模拟录音', row.bpm, sheet.id), reviewId: row.id }
  row.tape = tape.id
  for (const harmonicaShift of [-24, -12, -3, 0, 2, 7, 12, 36]) {
    const shifted = { ...row, harmonicaShift }
    const recording = { ...tape, harmonicaShift }
    expect((await decode(archive(sheet, shifted, recording))).items).toEqual([
      sheet,
      shifted,
      recording,
    ])
  }
  for (const harmonicaShift of [-25, 37, 1.5, null, '2']) {
    const bad = { ...tape, harmonicaShift }
    await expect(decode(archive(bad as typeof tape))).rejects.toThrow()
    expect(validPracticeReview({ ...row, harmonicaShift })).toBe(false)
  }
})

test('恢复 C5 备份时同步旧口琴评分和录音，保留音高、偏差、成绩和书签，重复恢复不再移调', async () => {
  const old = structuredClone(sheet)
  old.tonicOctave = 5
  old.star = true
  old.marks = [{ name: '重点', bpm: 56, left: 1, right: 2, loop: true }]
  Object.assign(old.steps[4], { name: 'D♯4', chord: [67, 70], chordNames: ['G4', 'B♭4'], grace: 64 })
  const row = { ...(await recorded()), version: await scoreVersion(old), tape: 'clip' }
  const tape = {
    ...makeTape(new Int16Array([1, 2, 3]), '模拟录音', row.bpm, old.id),
    id: row.tape,
    reviewId: row.id,
  }
  const standalone = { ...tape, id: 'audio-only', reviewId: 'unsaved' }
  // A tape can occur before either its review or its sheet in an archive.
  const { items } = await decode(archive(tape, standalone, row, old))
  const converted = items.find((v) => v.kind === 'sheet')!
  const review = items.find((v) => v.kind === 'practiceReview')!
  const clip = items.find((v) => v.kind === 'tape')!
  expect(converted).toMatchObject({
    id: old.id,
    time: old.time,
    marks: old.marks,
    star: true,
    tonicOctave: 4,
  })
  expect(converted.steps[4]).toMatchObject({
    midi: 51,
    name: 'D♯3',
    chord: [55, 58],
    chordNames: ['G3', 'B♭3'],
    grace: 52,
  })
  expect(converted.parts![0].steps[0].midi).toBe(51)
  expect(recordingSteps(clip, converted)).toEqual(old.steps)
  expect(clip).toEqual({ ...tape, harmonicaShift: 12 })
  expect(items[1]).toEqual({ ...standalone, harmonicaShift: 12 })
  const version = await scoreVersion(converted)
  expect(version).not.toBe(row.version)
  expect(review).toEqual({ ...row, version, harmonicaShift: 12 })
  expect(mismatch(review, { ...row, id: 'next', version, harmonicaShift: 12 })).toBe('')
  expect(targets(converted.steps, 1, 5, row.bpm, review)).toEqual(
    targets(old.steps, 1, 5, row.bpm, row),
  )
  expect((await decode(archive(...items))).items).toEqual(items)
})

test('其他谱本、其他乐器、已移调成绩和普通 C4 谱的评分维持原样', async () => {
  const old = { ...sheet, tonicOctave: 5 as const }
  const row = await recorded()
  const tape = { ...makeTape(new Int16Array(8), '原录音', row.bpm, old.id), reviewId: row.id }
  const previous = { ...row, version: 'f'.repeat(64), tape: tape.id }
  const piano = { ...row, instrument: 'piano' as const, id: 'piano' }
  const shifted = { ...row, harmonicaShift: 12, id: 'already-shifted' }
  const rows = [previous, tape, piano, shifted]
  expect((await decode(archive(old, ...rows))).items.slice(1)).toEqual(rows)
  expect((await decode(archive(sheet, row))).items).toEqual([sheet, row])
  const low = structuredClone(old)
  low.parts![0].steps[0].grace = 11
  const lowRow = { ...row, version: await scoreVersion(low) }
  expect((await decode(archive(low, lowRow))).items).toEqual([low, lowRow])
})

test('保留旧评分，缩短谱面后仍能恢复旧谱版本的评分快照', async () => {
  const row = await recorded()
  const legacy: PerformanceRow = {
    kind: 'performance',
    id: 'legacy',
    time: 2,
    score: 90,
    instrument: 'harmonica',
    sheet: sheet.id,
    name: sheet.name,
    bpm: 70,
    a4: 440,
    tolerance: 25,
    duration: 1,
    left: 0,
    right: 0,
    bars: [],
    notes: [],
  }
  expect(canStore(legacy.kind)).toBe(false)
  expect((await decode(archive(sheet, legacy))).items).toEqual([sheet, legacy])
  const shorter = { ...sheet, steps: sheet.steps.slice(0, 3) }
  const data = await decode(archive(shorter, legacy, row))
  expect(data.items).toEqual([shorter, legacy, row])
  expect(await scoreVersion(shorter)).not.toBe(row.version)
})

test('拒绝不完整、错位或含有额外原声数据的评分记录，写入前先校验', async () => {
  const row = await recorded()
  for (const change of [
    { id: '' },
    { id: row.sheet },
    { time: -1 },
    { tape: '' },
    { version: 'unknown' },
    { version: 12 },
    { left: 2 },
    { right: 4999 },
    { bpm: NaN },
    { tolerance: 101 },
    { a4: 399 },
    { score: 102 },
    { topD: 0 },
    { instrument: 'unknown' },
    { mode: '等音慢练' },
    { transpose: 7 },
    { harmonicaShift: 37 },
    { harmonicaShift: 12, instrument: 'voice' },
    { notes: new Array(row.notes.length) },
    { notes: [...row.notes].reverse() },
    { audio: 'raw' },
  ]) {
    const bad = { ...row, ...change }
    expect(validPracticeReview(bad)).toBe(false)
    await expect(decode(archive(bad as PracticeReview))).rejects.toThrow()
  }
  for (const change of [
    { index: 8 },
    { cents: null },
    { delay: Infinity },
    { duration: -1 },
    { issues: ['其他'] },
    { issues: new Array(1) },
    { score: 101 },
    { audio: 'raw' },
    { issues: ['漏音'] },
  ]) {
    const bad = structuredClone(row)
    Object.assign(bad.notes[0], change)
    expect(validPracticeReview(bad)).toBe(false)
  }
  const incomplete = { ...row, notes: [] }
  await expect(put(incomplete)).rejects.toThrow('评分记录无效')
  await expect(saveGroup([sheet, incomplete])).rejects.toThrow('评分记录无效')
})
