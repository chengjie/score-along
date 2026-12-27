import { expect, test } from 'vitest'
import { decode, encode } from '../src/learning/archive'
import { compare, type PerformanceRow } from '../src/learning/follow'
import { makeSteps } from '../src/learning/phrasing'
import { scoreVersion, validPracticeReview, type PracticeReview } from '../src/learning/practiceReview'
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
