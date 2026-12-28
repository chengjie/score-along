import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  compositionDrafts,
  compositionLayout,
  compositionSheet,
  deleteComposition,
  eraseNote,
  newComposition,
  normalizeComposition,
  storeComposition,
  writeNote,
} from '../src/learning/composition'
import { useComposition } from '../src/learning/useComposition'
import { compositionSource, copyComposition, editComposition } from '../src/learning/compositionSource'
import { numbersPreview } from '../src/learning/compositionPhrases'
import * as editor from '../src/learning/editor'
import { decode, encode } from '../src/learning/archive'
import { getItem, putSheetIfCurrent, listPracticeReviews } from '../src/learning/shelf'
import type { Sheet } from '../src/learning/scoreFiles'

vi.mock('../src/learning/shelf', () => ({
  getItem: vi.fn(),
  putSheetIfCurrent: vi.fn(async () => true),
  listPracticeReviews: vi.fn(async () => []),
}))

// Like Storage, expose the saved keys for enumeration by the drafts menu.
class DraftStore {
  [key: string]: unknown
  getItem(key: string) {
    return this[key] ?? null
  }
  setItem(key: string, value: string) {
    this[key] = value
  }
  removeItem(key: string) {
    delete this[key]
  }
}
beforeEach(() => {
  vi.stubGlobal('localStorage', new DraftStore())
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

const { layout } = editor
const tone = { midi: 60, length: 1 }
const rest = { midi: null, length: 0.5 }
const other = {
  name: '附加声部',
  bpm: 90,
  steps: layout([{ midi: 48, length: 1, chord: [52], lyric: '字' }], 3, 0),
}
const legacy = {
  title: '原编辑谱',
  raw: ' 1 | 0 ',
  root: 71,
  width: 3,
  tempo: 123,
  shift: 2,
  notes: [
    { ...tone, chord: [63], grace: 61, harmony: 'C' },
    { ...rest, chord: [] },
  ],
  other: [other],
}
const legacyKey = 'studio.editor.draft'

function restoreSheets(...items: Sheet[]) {
  return decode(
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
      items,
      banks: [],
      local: {},
    }),
  )
}

test('旧编辑器草稿仅转入一次，保留原文、附加声部及跨八度移调，删除副本不改旧键', async () => {
  const recent = { ...newComposition(), modified: 500, name: '已有作品' }
  storeComposition(recent)
  localStorage.setItem(legacyKey, JSON.stringify(legacy))
  const s = useComposition(false)
  expect(s.draft.value).toEqual(recent)
  const drafts = s.listDrafts()
  expect(drafts).toHaveLength(2)
  expect(drafts[1]).toMatchObject({
    legacy: true,
    name: legacy.title,
    raw: legacy.raw,
    music: {
      notes: [
        { midi: 62, chord: [65], grace: 63, harmony: 'D' },
        { ...rest, chord: [] },
      ],
      bpm: 123,
      root: 61,
      beats: 3,
    },
  })
  s.open(drafts[1])
  const reopened = useComposition(false)
  expect(reopened.listDrafts()).toHaveLength(2)
  expect(reopened.music.value.parts).toEqual(legacy.other)
  reopened.configure({ instrument: 'harmonica' })
  expect(reopened.tonicOctave.value).toBe(4)
  expect(reopened.rawRoot.value).toBe(73)
  const { fragment } = numbersPreview(legacy.raw, reopened.music.value, reopened.rawRoot.value)
  expect(fragment[0].midi).toBe(73)
  reopened.setRaw('')
  expect(reopened.rawRoot.value).toBe(61)
  const sheet = (await reopened.save(legacy.title, '编辑谱', false))!
  expect(sheet.steps).toEqual(layout([legacy.notes[0], rest], 3, 2, -5))
  expect(sheet.parts).toEqual(legacy.other)
  expect((await restoreSheets(sheet)).items).toEqual([sheet])
  vi.mocked(getItem).mockResolvedValue(sheet)
  expect(await reopened.save(legacy.title, '编辑谱', false)).toBe(sheet)
  reopened.remove(drafts[1].id)
  expect(useComposition(false).listDrafts()).toEqual([recent])
  expect(localStorage.getItem(legacyKey)).toBe(JSON.stringify(legacy))
})

test('旧稿仅有未解析的简谱也可恢复，空稿不转入，损坏和空间不足保留原件并允许重试', () => {
  const blank = {
    title: '我的练习谱',
    notes: [],
    other: [],
    raw: ' ',
    root: 60,
    shift: 0,
    width: 4,
    tempo: 80,
  }
  localStorage.setItem(legacyKey, JSON.stringify(blank))
  expect(useComposition(false).listDrafts()).toEqual([])
  for (const invalid of ['{', JSON.stringify({ ...legacy, other: [{}] })]) {
    localStorage.setItem(legacyKey, invalid)
    const s = useComposition(false)
    expect(s.legacyWarning.value).toContain('原草稿已保留')
    expect(s.listDrafts()).toEqual([])
    expect(localStorage.getItem(legacyKey)).toBe(invalid)
  }
  const raw = ' ( 未录完 '
  localStorage.setItem(legacyKey, JSON.stringify({ ...blank, raw }))
  vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => {
    throw Error('quota')
  })
  expect(useComposition(false).legacyWarning.value).toContain('空间')
  expect(useComposition(false).draft.value.raw).toBe(raw)
  expect(useComposition(false).listDrafts()).toHaveLength(1)
})

test('旧稿尚未写音时仍保留已设置的标题和拍号', () => {
  localStorage.setItem(legacyKey, JSON.stringify({ ...legacy, notes: [], other: [], raw: '' }))
  const restored = useComposition(false)
  expect(restored.draft.value).toMatchObject({
    name: legacy.title,
    legacy: true,
    music: { beats: legacy.width, notes: [] },
  })
})

test.each([
  [24, 6],
  [-24, 2],
  [0, 5],
])('旧稿仅有简谱时按移调 %d 半音、%d 拍还原', (shift, width) => {
  const source = { ...legacy, notes: [], other: undefined, shift, width }
  localStorage.setItem(legacyKey, JSON.stringify(source))
  const s = useComposition(false)
  expect(s.music.value.beats).toBe(width)
  expect(s.draft.value.raw).toBe(source.raw)
  expect(s.rawRoot.value).toBe(source.root + shift)
  const { result } = numbersPreview(source.raw, s.music.value, s.rawRoot.value)
  expect(s.edit(result)).toBe(true)
  expect(s.music.value.notes[0].midi).toBe(source.root + shift)
  expect(s.listDrafts()).toHaveLength(1)
})

test('确认插入一次保存音符和原文，撤销还原旧稿八度，重做不覆盖新输入', () => {
  localStorage.setItem(legacyKey, JSON.stringify(legacy))
  const s = useComposition(false)
  const writes = vi.spyOn(localStorage, 'setItem')
  const { result } = numbersPreview(legacy.raw, s.music.value, s.rawRoot.value)
  expect(s.edit(result, 'numbers')).toBe(true)
  expect(writes).toHaveBeenCalledTimes(1)
  expect(s.listDrafts()[0].raw).toBeUndefined()
  expect(s.rawRoot.value).toBe(61)
  s.undo()
  expect(s.draft.value.raw).toBe(legacy.raw)
  expect(s.rawRoot.value).toBe(73)
  s.undo(true)
  expect(s.draft.value.raw).toBeUndefined()
  s.undo()
  s.setRaw('未完成的下一句')
  s.undo(true)
  expect(s.draft.value.raw).toBe('未完成的下一句')
  s.undo()
  expect(s.draft.value.raw).toBe('未完成的下一句')
})

test('所有乐器按同一谱面基准输入数字，切换、重开和撤销后仍按调号取主音', () => {
  const s = useComposition(true)
  s.configure({ instrument: 'harmonica' })
  expect(s.inputRoot.value).toBe(60)
  s.setRaw("1, 1 1'")
  s.configure({ instrument: 'piano' })
  expect(s.inputRoot.value).toBe(60)
  const restored = useComposition(false)
  const preview = numbersPreview(
    restored.draft.value.raw!,
    restored.music.value,
    restored.rawRoot.value,
  )
  expect(preview.fragment.map((n) => n.midi)).toEqual([48, 60, 72])
  expect(restored.edit(preview.result, 'numbers')).toBe(true)
  expect(restored.rawRoot.value).toBe(60)
  const score = restored.plan.value.steps
  restored.configure({ instrument: 'harmonica' })
  expect(restored.plan.value.steps).toEqual(score)
  expect(restored.tonicOctave.value).toBe(4)
  expect(restored.rawRoot.value).toBe(60)
  restored.undo()
  expect(restored.draft.value.raw).toBe("1, 1 1'")
  expect(restored.rawRoot.value).toBe(60)
  expect(restored.tonicOctave.value).toBe(4)
  restored.undo(true)
  expect(restored.tonicOctave.value).toBe(4)
  restored.undo()
  restored.edit({ root: 62 })
  expect(restored.inputRoot.value).toBe(62)
})

test('旧版口琴草稿的简谱和新输入均使用 C4，原谱不被重写', () => {
  const old = { ...newComposition(), modified: 1, instrument: 'harmonica' as const, raw: '1' }
  storeComposition(old)
  const s = useComposition(false)
  expect(s.inputRoot.value).toBe(60)
  expect(s.rawRoot.value).toBe(60)
  expect(compositionDrafts()).toEqual([old])
  s.setRaw('1 0')
  expect(s.rawRoot.value).toBe(60)
  s.setRaw('')
  expect(s.rawRoot.value).toBe(60)
  s.setRaw('1')
  expect(useComposition(false).rawRoot.value).toBe(60)
})

test('旧版有音符的口琴稿沿用 C4，未插入文字独立保留原八度，清空音符仍可续写', () => {
  const old = {
    ...newComposition(),
    modified: 1,
    instrument: 'harmonica' as const,
    raw: '1',
    rawOctave: 1,
  }
  old.music = writeNote(old.music, tone)
  storeComposition(old)
  const s = useComposition(false)
  expect(s.inputRoot.value).toBe(60)
  expect(s.rawRoot.value).toBe(72)
  expect(s.plan.value.steps[0].midi).toBe(60)
  expect(compositionDrafts()).toEqual([old])
  s.edit(eraseNote(s.music.value))
  expect(useComposition(false).inputRoot.value).toBe(60)
  s.undo()
  expect(s.tonicOctave.value).toBe(4)
  expect(s.music.value.notes).toEqual([tone])
  s.setRaw('')
  expect(s.rawRoot.value).toBe(60)
})

test('已标记的 C5 草稿按整稿转为 C4，保留未完成文字、选区、拼写及原有入库关系', async () => {
  const old = {
    ...newComposition(),
    modified: 130,
    savedAt: 100,
    sheetId: 'linked',
    instrument: 'piano' as const,
    practice: 'harmonica' as const,
    raw: ' 1 | (2',
    rawOctave: 1,
  }
  const sustained = {
    midi: 73,
    length: 5,
    spelling: 'D♭5',
    grace: 72,
    chord: [76, 80],
    chordNames: ['E♮5', 'A♭5'],
    fingering: 1,
    lyric: '字',
    tieMarks: [{ tick: 3840, harmony: 'C', fingering: 3 }],
  }
  old.music = {
    ...old.music,
    tonicOctave: 5,
    notes: [sustained, rest],
    parts: [other],
    selected: true,
    end: 1,
  }
  const original = structuredClone(old)
  storeComposition(old)
  const writes = vi.spyOn(localStorage, 'setItem')
  const s = useComposition(false, undefined, old.id)
  expect(s.draft.value).toMatchObject({
    id: old.id,
    modified: old.modified,
    savedAt: old.savedAt,
    sheetId: old.sheetId,
    practice: old.practice,
    raw: old.raw,
    music: {
      tonicOctave: 4,
      root: 60,
      cursor: 0,
      end: 1,
      selected: true,
      notes: [
        {
          ...sustained,
          midi: 61,
          spelling: 'D♭4',
          grace: 60,
          chord: [64, 68],
          chordNames: ['E♮4', 'A♭4'],
        },
        rest,
      ],
      parts: [{ steps: [{ midi: 36, name: 'C2', chord: [40], chordNames: ['E2'] }] }],
    },
  })
  expect(s.rawRoot.value).toBe(60)
  expect(normalizeComposition(s.draft.value)).toBe(s.draft.value)
  expect(normalizeComposition({ ...old, rawOctave: 0 }).rawOctave).toBe(0)
  expect(writes).not.toHaveBeenCalled()
  expect(JSON.parse(localStorage.getItem('studio.composition.v1.' + old.id)!)).toEqual(old)
  const expected = s.plan.value.steps
  expect(expected.map((n) => n.midi)).toEqual([61, 61, null])
  expect(expected[1]).toMatchObject({ tieIn: true, harmony: 'C', fingering: 3 })
  const prior = { ...compositionSheet({ ...old, savedAt: undefined }), time: old.savedAt }
  vi.mocked(getItem).mockResolvedValueOnce(prior)
  expect(await s.save(old.name, old.category, false)).toBe(prior)
  expect(putSheetIfCurrent).not.toHaveBeenCalled()
  s.configure({ instrument: 'harmonica' })
  s.edit({ bpm: 110 })
  s.undo()
  const again = useComposition(false, undefined, old.id)
  expect(again.plan.value.steps).toEqual(expected)
  expect(again.rawRoot.value).toBe(60)
  expect(again.draft.value.raw).toBe(old.raw)
  expect(old).toEqual(original)
})

test('C5 旧稿主音、倚音、和弦或附加声部过低时全稿保留，避免截断与部分转换', () => {
  for (const patch of [
    { notes: [{ ...tone, midi: 11 }] },
    { notes: [{ ...tone, grace: 0 }] },
    { notes: [{ ...tone, chord: [11] }] },
    { parts: [{ ...other, steps: layout([{ ...tone, midi: 11 }], 3, 0) }] },
  ]) {
    const old = { ...newComposition(), modified: 10, raw: '1', rawOctave: 1 }
    old.music = { ...old.music, notes: [tone], tonicOctave: 5, ...patch }
    storeComposition(old)
    expect(normalizeComposition(old)).toBe(old)
    expect(useComposition(false, undefined, old.id).draft.value).toEqual(old)
    expect(compositionSheet(old).tonicOctave).toBe(5)
  }
})

test('先写休止再用口琴创作，入库、另存和撤销至空白均以 C4 为基准', async () => {
  const s = useComposition(true)
  s.edit(writeNote(s.music.value, rest))
  s.configure({ instrument: 'harmonica' })
  s.edit(writeNote(s.music.value, { ...tone, midi: s.inputRoot.value }))
  s.configure({ instrument: 'piano' })
  expect(useComposition(false).inputRoot.value).toBe(60)
  const saved = (await s.save('练习', '原创', false, 'guitar'))!
  expect(saved.tonicOctave).toBe(4)
  expect(saved.steps.map((step) => step.midi)).toEqual([null, 60])
  s.undo()
  s.undo()
  expect(s.music.value.notes).toEqual([])
  expect(useComposition(false).inputRoot.value).toBe(60)
  s.undo(true)
  s.undo(true)
  vi.mocked(getItem).mockResolvedValueOnce(saved)
  expect(await s.save(saved.name, saved.category, false)).toBe(saved)
  const copy = (await s.save(saved.name, saved.category, true))!
  expect(copy.id).not.toBe(saved.id)
  expect(copy.tonicOctave).toBe(4)
})

function librarySheet(): Sheet {
  return {
    id: 'library-1',
    kind: 'sheet',
    name: '原谱.musicxml',
    category: '练习',
    star: true,
    tags: ['标签'],
    marks: [],
    bpm: 90,
    time: 450,
    parts: [other],
    steps: layout([tone], 3, 0).map((s) => ({ ...s, bar: 'A', tuplet: 1 })),
  }
}

test('完整备份兼容无介绍的旧谱，保留换行并拒绝无效或过长的介绍', async () => {
  const old = librarySheet()
  const sheet = { ...old, id: 'local', introduction: '甲\n' + '乙'.repeat(498) }
  expect((await restoreSheets(old, sheet)).items).toEqual([old, sheet])
  for (const introduction of [sheet.introduction + '丙', 5, null]) {
    await expect(restoreSheets({ ...old, introduction } as Sheet)).rejects.toThrow('备份内容无效')
  }
})

test('只写介绍的空白草稿可恢复，有旋律后练习一并入库', async () => {
  const s = useComposition(true)
  expect(s.setIntroduction('长'.repeat(501))).toBe(false)
  expect(s.listDrafts()).toEqual([])
  expect(s.setIntroduction('  练习目标\n保持拍速  ')).toBe(true)
  const text = '练习目标\n保持拍速'
  const resumed = useComposition(false, undefined, s.draft.value.id)
  expect(resumed.draft.value.introduction).toBe(text)
  expect(resumed.notes.value).toEqual([])
  expect(resumed.canSave.value).toBe(false)
  resumed.edit(writeNote(resumed.music.value, tone))
  expect(await resumed.save('练习稿', '原创', false, 'piano')).toMatchObject({ introduction: text })
  expect(resumed.draft.value.clean).toBe(true)
})

test('只改介绍不改变曲谱时间、书签和评分，恢复默认后不保存空字段', async () => {
  const original = {
    ...librarySheet(),
    introduction: '初稿',
    marks: [{ name: '重点', left: 0, right: 0, bpm: 80, loop: false }],
  }
  const s = useComposition(true, editComposition(original))
  s.setIntroduction('临时说明')
  expect(s.draft.value.clean).toBe(false)
  s.setIntroduction('初稿')
  expect(s.draft.value.clean).toBe(true)
  expect(s.draft.value.originalIntroduction).toBeUndefined()
  s.setIntroduction('修改后的说明')
  vi.mocked(getItem).mockResolvedValueOnce(original)
  const saved = (await s.save(original.name, original.category, false, 'guitar'))!
  expect(saved).toEqual({ ...original, introduction: '修改后的说明' })
  expect(putSheetIfCurrent).toHaveBeenCalledWith(saved, original)
  expect(s.draft.value.clean).toBe(true)
  s.setIntroduction('  ')
  const resumed = useComposition(false, undefined, s.draft.value.id)
  expect(resumed.draft.value.introduction).toBe('')
  vi.mocked(getItem).mockResolvedValueOnce(saved)
  const restored = (await resumed.save(original.name, original.category, false))!
  expect(restored).not.toHaveProperty('introduction')
  expect(restored.time).toBe(original.time)
  expect(resumed.draft.value.originalIntroduction).toBeUndefined()
  expect(listPracticeReviews).not.toHaveBeenCalled()
})

test('旧稿读最新曲库介绍，编辑冲突时保护双方文字并允许另存', async () => {
  const original = librarySheet()
  const s = useComposition(true, editComposition(original))
  const newer = { ...original, introduction: '曲库新介绍' }
  vi.mocked(getItem).mockResolvedValueOnce(newer)
  await s.refreshIntroduction()
  expect(s.draft.value.introduction).toBe(newer.introduction)
  expect(editComposition(newer).introduction).toBe(newer.introduction)
  s.setIntroduction('编辑器未保存')
  const competing = { ...original, introduction: '曲库又有更新' }
  const reopened = useComposition(true, editComposition(competing))
  await reopened.refreshIntroduction()
  expect(reopened.draft.value.introduction).toBe('编辑器未保存')
  vi.mocked(getItem).mockResolvedValueOnce(competing)
  await expect(reopened.save(original.name, original.category, false)).rejects.toThrow('另存副本')
  expect(putSheetIfCurrent).not.toHaveBeenCalled()
  expect((await reopened.save('新副本', '改编', true))?.introduction).toBe('编辑器未保存')
  expect(reopened.draft.value.originalIntroduction).toBeUndefined()
})

test('空介绍可识别并发修改，相同文字合并为未改动的已保存谱', async () => {
  const original = librarySheet()
  const s = useComposition(true, editComposition(original))
  s.setIntroduction('手写')
  expect(s.draft.value.originalIntroduction).toBe('')
  const competing = { ...original, introduction: '新内容' }
  vi.mocked(getItem).mockResolvedValue(competing)
  await expect(s.save(original.name, original.category, false)).rejects.toThrow('另存副本')
  s.setIntroduction('新内容')
  expect(await s.save(original.name, original.category, false)).toBe(competing)
  expect(s.draft.value.clean).toBe(true)
  expect(putSheetIfCurrent).not.toHaveBeenCalled()
})

test('另存时单独改写或清空介绍，不修改原谱草稿', async () => {
  const original = { ...librarySheet(), introduction: '原谱介绍' }
  for (const text of ['新副本介绍', '']) {
    const s = useComposition(true, editComposition(original))
    const before = s.draft.value
    const copy = (await s.save('副本', '改编', true, undefined, false, text))!
    expect(copy.introduction).toBe(text || undefined)
    expect(compositionDrafts().find((d) => d.id === before.id)).toEqual(before)
  }
})

test('改写曲谱介绍后原草稿可续写，重存与另存都采用最新介绍，清空后不带回旧文字', async () => {
  const original = { ...librarySheet(), introduction: '旧介绍' }
  const s = useComposition(true, editComposition(original))
  s.edit({ bpm: 100 })
  const revised = { ...original, introduction: '新介绍' }
  expect(editComposition(revised).id).toBe(s.draft.value.id)
  vi.mocked(getItem).mockResolvedValueOnce(revised)
  const updated = (await s.save(original.name, original.category, false))!
  expect(updated).toMatchObject({ introduction: '新介绍', bpm: 100 })
  const latest = { ...updated, introduction: '另存前更新' }
  vi.mocked(getItem).mockResolvedValueOnce(latest)
  const copy = (await s.save('另存', original.category, true))!
  expect(copy.introduction).toBe(latest.introduction)
  delete copy.introduction
  vi.mocked(getItem).mockResolvedValueOnce(copy)
  s.edit({ bpm: 110 })
  expect(await s.save(copy.name, copy.category, false)).not.toHaveProperty('introduction')
})

test('完整副本的自定义介绍随草稿恢复，选段使用新介绍，异常草稿不影响其他副本', () => {
  const source = { ...librarySheet(), introduction: '段落提示' }
  const { draft } = copyComposition(source)
  storeComposition(draft)
  storeComposition({ ...newComposition(), introduction: '长'.repeat(501) })
  expect(compositionDrafts()).toEqual([draft])
  expect(compositionSheet(compositionDrafts()[0]).introduction).toBe(source.introduction)
  const excerpt = copyComposition(source, { left: 0, right: 0 })
  expect(compositionSheet(excerpt.draft)).not.toHaveProperty('introduction')
})

test('曲谱备份兼容旧谱，C5 口琴稿全谱、选段、重开及更新只转换一次', async () => {
  const old = librarySheet()
  const sheet = {
    ...old,
    id: 'harmonica-1',
    tonicOctave: 5 as const,
    steps: layout([{ ...tone, midi: 72 }], 3, 0),
  }
  const [ordinary, converted] = (await restoreSheets(old, sheet)).items
  expect(ordinary).toEqual(old)
  const steps = [{ midi: 60, name: 'C4', length: 1 }]
  expect(converted).toMatchObject({
    id: sheet.id,
    time: sheet.time,
    tonicOctave: 4,
    steps,
    parts: [{ steps: [{ midi: 36, chord: [40] }] }],
  })
  await expect(restoreSheets({ ...sheet, tonicOctave: 6 } as unknown as Sheet)).rejects.toThrow(
    '备份内容无效',
  )
  for (const selection of [undefined, { left: 0, right: 0 }]) {
    const { draft } = compositionSource(sheet, selection)
    expect(draft.music.tonicOctave).toBe(4)
    expect(compositionSheet(draft)).toMatchObject({ tonicOctave: 4, steps })
  }
  const s = useComposition(true, editComposition(sheet))
  s.configure({ instrument: 'guitar' })
  expect(s.inputRoot.value).toBe(60)
  expect(editComposition(sheet).id).toBe(s.draft.value.id)
  expect(editComposition(converted as Sheet).id).toBe(s.draft.value.id)
  const otherVersion = { ...sheet, time: sheet.time + 1, tonicOctave: 4 as const }
  expect(editComposition(otherVersion).id).not.toBe(s.draft.value.id)
  expect(() => compositionSheet(s.draft.value, otherVersion)).toThrow('另存副本')
  // Even if the local library could not yet be upgraded, an unchanged
  // composition must not rewrite the original or detach past reviews.
  vi.mocked(getItem).mockResolvedValueOnce(sheet)
  expect(await s.save(sheet.name, sheet.category, false)).toMatchObject({
    id: sheet.id,
    time: sheet.time,
    tonicOctave: 4,
    steps,
  })
  expect(listPracticeReviews).not.toHaveBeenCalled()
  expect(putSheetIfCurrent).not.toHaveBeenCalled()
  s.edit({ bpm: 100 })
  vi.mocked(getItem).mockResolvedValueOnce(converted)
  expect(await s.save(sheet.name, sheet.category, false)).toMatchObject({
    id: sheet.id,
    tonicOctave: 4,
    steps,
  })
  expect(sheet.steps[0].midi).toBe(72)
})

test('只有休止符的老谱在编辑、改编和选段时都保留原记谱基准', () => {
  const old = { ...librarySheet(), parts: undefined, steps: layout([rest], 3, 0) }
  for (const draft of [
    editComposition(old),
    compositionSource(old).draft,
    compositionSource(old, { left: 0, right: 0 }).draft,
  ]) {
    const s = useComposition(true, draft)
    s.configure({ instrument: 'harmonica' })
    expect(s.inputRoot.value).toBe(60)
  }
})

test('原谱名及空分类原样保留，不受新作品默认值影响', async () => {
  const original = { ...librarySheet(), category: '', name: ' 长名称 '.repeat(30) }
  vi.mocked(getItem).mockResolvedValue(original)
  const s = useComposition(true, editComposition(original))
  expect(await s.save(original.name, '', false)).toBe(original)
  s.edit({ bpm: 100 })
  expect(await s.save(original.name, '', false)).toMatchObject({
    name: original.name,
    category: '',
    bpm: 100,
  })
})

test('从曲库打开编辑保留原谱编号与元数据，重复打开匹配未完成草稿，版本变化另开', async () => {
  const original = librarySheet()
  const saved = structuredClone(original)
  const s = useComposition(true, editComposition(original))
  const id = s.draft.value.id
  expect(id).not.toBe(original.id)
  vi.mocked(getItem).mockResolvedValue(original)
  expect(await s.save(original.name, original.category, false)).toBe(original)
  expect(putSheetIfCurrent).not.toHaveBeenCalled()
  s.setRaw(' 仍在整理 ')
  s.rename('更名')
  const d = editComposition(original)
  expect(d).toEqual(s.draft.value)
  const updated = (await s.save(d.name, d.category, false))!
  expect(getItem).toHaveBeenLastCalledWith(original.id)
  expect(updated).toMatchObject({ ...original, name: d.name, time: expect.any(Number) })
  expect(editComposition(updated).id).toBe(id)
  const changed = { ...updated, time: updated.time + 1, bpm: 99 }
  const another = useComposition(true, editComposition(changed))
  expect(another.draft.value.id).not.toBe(id)
  expect(another.music.value.bpm).toBe(99)
  expect(another.listDrafts()).toContainEqual(s.draft.value)
  vi.mocked(getItem).mockResolvedValue(changed)
  await expect(s.save(d.name, d.category, false)).rejects.toThrow('另存副本')
  vi.mocked(getItem).mockResolvedValue(undefined)
  const copy = (await s.save('新副本', '练习', true))!
  expect(copy.id).not.toBe(original.id)
  expect(copy.parts).toEqual(original.parts)
  expect(s.draft.value.sheetId).toBeUndefined()
  expect(s.draft.value.id).toBe(copy.id)
  expect(s.listDrafts()).toHaveLength(3)
  expect(original).toEqual(saved)
})

test('原作曲 v1 草稿保留入库关系，外部改变分类另开草稿，旧内容不被覆盖', () => {
  const draft = newComposition()
  draft.music.notes = [tone]
  const original = compositionSheet(draft)
  const prior = { ...draft, modified: 100, savedAt: original.time, name: '未完成的新名称' }
  storeComposition(prior)
  expect(editComposition(original)).toEqual(prior)
  const next = useComposition(true, editComposition({ ...original, category: '新分类' }))
  expect(next.draft.value.id).not.toBe(original.id)
  expect(next.draft.value.sheetId).toBe(original.id)
  expect(next.listDrafts()).toContainEqual(prior)
})

test('全谱副本立即落盘并独立复制声部，选段仅复制主旋律，原始文本按草稿隔离', () => {
  const original = librarySheet()
  const s = useComposition(true)
  s.open()
  expect(s.listDrafts()).toEqual([])
  const { draft } = compositionSource(original)
  s.open(draft)
  expect(useComposition(false).music.value.parts).toEqual(original.parts)
  expect(draft.music.parts?.[0].steps[0].chord).not.toBe(original.parts?.[0].steps[0].chord)
  expect(compositionSheet(draft).id).not.toEqual(original.id)
  s.setRaw('1  0')
  s.open(compositionSource(original, { left: 0, right: 0 }).draft)
  expect(s.music.value.parts).toBeUndefined()
  expect(s.draft.value.raw).toBeUndefined()
  expect(useComposition(false, undefined, draft.id).draft.value.raw).toBe('1  0')
})

test('修改声部可撤销重做，确认后能追加旋律并保留原谱书签', async () => {
  const original = {
    ...librarySheet(),
    marks: [{ name: '书签', left: 0, right: 0, loop: true, bpm: 80 }],
  }
  const s = useComposition(true, editComposition(original))
  vi.mocked(getItem).mockResolvedValue(original)
  expect(s.edit({ parts: [{ ...other, steps: [] }] })).toBe(false)
  expect(s.edit({ parts: [] })).toBe(true)
  s.undo()
  expect(s.music.value.parts).toEqual(original.parts)
  s.undo(true)
  expect(useComposition(false).music.value.parts).toEqual([])
  vi.mocked(listPracticeReviews).mockResolvedValueOnce([
    {} as Awaited<ReturnType<typeof listPracticeReviews>>[number],
  ])
  await expect(s.save('更新', '练习', false)).rejects.toThrow('旧评分')
  s.edit(writeNote(s.music.value, rest))
  const updated = await s.save('更新', '练习', false, undefined, true)
  expect(updated).toMatchObject({ parts: [], marks: original.marks, steps: [tone, rest] })
  expect(original.parts).toEqual([other])
})

test('有历史评分时修改旋律须重新确认，保持原曲和练习对象', async () => {
  const s = useComposition(true)
  s.edit(writeNote(s.music.value, tone))
  const saved = (await s.save('甲', '原创', false, 'guitar'))!
  vi.mocked(getItem).mockResolvedValue(saved)
  vi.mocked(listPracticeReviews).mockResolvedValueOnce([
    {} as Awaited<ReturnType<typeof listPracticeReviews>>[number],
  ])
  s.edit(writeNote(s.music.value, rest))
  await expect(s.save('甲', '原创', false)).rejects.toThrow('旧评分')
  expect(putSheetIfCurrent).toHaveBeenCalledTimes(1)
  expect((await s.save('甲', '原创', false, undefined, true))?.steps).toHaveLength(2)
  expect(s.draft.value.practice).toBe('guitar')
  expect(saved.steps).toHaveLength(1)
})

test('副本落盘后重启按指定草稿恢复选区、三连音和已有标记', () => {
  const source = newComposition()
  source.music.notes = Array.from({ length: 3 }, () => ({
    ...tone,
    tuplet: 3,
    length: 1 / 3,
    lyric: '字',
    harmony: 'C',
  }))
  const s = useComposition(true, source)
  s.move(0, true, 0, 2)
  s.configure({ instrument: 'guitar', tuning: 'openG' })
  const other = useComposition(true)
  other.rename('另一份')
  const reads = vi.spyOn(localStorage, 'getItem')
  const engraved = vi.spyOn(editor, 'layout')
  const recovered = useComposition(false, undefined, source.id)
  expect(recovered.draft.value).toEqual(s.draft.value)
  expect(recovered.plan.value.origins).toEqual([0, 1, 2])
  expect(reads).not.toHaveBeenCalledWith('studio.composition.v1.' + other.draft.value.id)
  expect(engraved).toHaveBeenCalledOnce()
  expect(useComposition(false, undefined, 'missing').music.value.notes).toHaveLength(0)
})

test('校验和显示共用一次排谱，改速度与选区保留布局，改拍号、调号、小节名和音符重排', () => {
  const engraved = vi.spyOn(editor, 'layout')
  const s = useComposition(true)
  expect(s.edit({ notes: [{ ...tone, length: 4 }] })).toBe(true)
  const initial = s.plan.value
  s.move(0, true)
  s.edit({ bpm: 90 })
  expect(s.plan.value).toBe(initial)
  expect(engraved).toHaveBeenCalledOnce()
  s.edit({ beats: 3 })
  expect(s.plan.value.first).toEqual([0, 2])
  s.edit({ root: 62 })
  expect(s.plan.value.steps[0].fifths).toBe(2)
  s.edit({ labels: ['弱起', 'A'] })
  expect(s.plan.value.steps.map((s) => s.bar)).toEqual(['弱起', 'A'])
  s.edit(writeNote(s.music.value, { midi: 64, length: 3 }))
  const valid = s.plan.value
  expect(valid.steps).toMatchObject([{ midi: 64, length: 3, bar: '弱起' }])
  expect(engraved).toHaveBeenCalledTimes(5)
  expect(s.edit({ notes: [{ ...tone, tieIn: true }] })).toBe(false)
  expect(s.plan.value).toBe(valid)
  s.undo()
  expect(s.plan.value.first).toEqual([0, 2])
  s.undo(true)
  expect(s.plan.value).toEqual(valid)
})

test('无效光标、选区或空拍不覆盖可恢复的本机草稿', () => {
  const s = useComposition(true)
  s.edit({ notes: [tone, rest] })
  const before = s.draft.value
  const writes = vi.spyOn(localStorage, 'setItem')
  s.move(0.5)
  s.move(NaN)
  s.move(0, true, 0, 1.5)
  s.move(1, false, 2)
  s.move(2, false, 1 / 7)
  s.move(2, false, -1)
  expect(writes).not.toHaveBeenCalled()
  expect(s.draft.value).toBe(before)
  s.move(2, false, 1 / 3)
  expect(useComposition(false, undefined, before.id).music.value.gap).toBe(1 / 3)
})

test('按编号删除草稿只读目标一次，内容变动、记录损坏或已删除均保留现状', () => {
  const expected = newComposition()
  storeComposition(expected)
  storeComposition(newComposition())
  const reads = vi.spyOn(localStorage, 'getItem')
  const key = 'studio.composition.v1.' + expected.id
  const updated = { ...expected, name: '已更名' }
  storeComposition(updated)
  expect(deleteComposition(expected.id, expected)).toBe(false)
  expect(reads.mock.calls).toEqual([[key]])
  expect(localStorage.getItem(key)).toBe(JSON.stringify(updated))
  localStorage.setItem(key, '{')
  expect(deleteComposition(expected.id, expected)).toBe(false)
  expect(localStorage.getItem(key)).toBe('{')
  storeComposition(expected)
  expect(deleteComposition(expected.id, expected)).toBe(true)
  expect(deleteComposition(expected.id, expected)).toBe(false)
  expect(compositionDrafts()).toHaveLength(1)
})

test('光标插入并前进，选中时原位改音，删除和退格分别作用于选中音和前一音', () => {
  const first = writeNote(newComposition().music, tone)
  const end = writeNote(first, tone)
  const inserted = writeNote({ ...end, cursor: 1 }, rest)
  expect(inserted).toMatchObject({ cursor: 2, notes: [tone, rest, tone] })
  expect(end.notes).toEqual([tone, tone])
  const replacement = { midi: 62, length: rest.length }
  const updated = writeNote({ ...inserted, cursor: 1, selected: true }, replacement)
  expect(updated).toMatchObject({ cursor: 1, selected: true, notes: [tone, replacement, tone] })
  expect(eraseNote(updated)).toMatchObject({ cursor: 1, selected: false, notes: end.notes })
  expect(eraseNote(inserted).notes).toEqual(end.notes)
  expect(eraseNote(end)).toEqual(first)
  const start = { ...first, cursor: 0 }
  expect(eraseNote(start)).toEqual(start)
})

test('点击空白拍位后仅在落笔时补休止，延音和跨小节休止均映射回完整音符', () => {
  const m = { ...newComposition().music, beats: 2, gap: 3.5 }
  expect(eraseNote(m)).toMatchObject({ gap: 0, notes: [] })
  const written = writeNote(m, { ...tone, length: 3 })
  expect(written).toMatchObject({
    gap: 0,
    cursor: 2,
    notes: [
      { midi: null, length: 3.5 },
      { midi: 60, length: 3 },
    ],
  })
  const { steps, first, origins } = compositionLayout(written)
  expect(first).toEqual([0, 2, 5])
  expect(origins).toEqual([0, 0, 1, 1, 1])
  expect(steps.map((s) => [s.length, s.tieIn, s.tieOut])).toEqual([
    [2, false, false],
    [1.5, false, false],
    [0.5, false, true],
    [2, true, true],
    [0.5, true, false],
  ])
  const replaced = writeNote({ ...written, cursor: origins[4], selected: true }, tone)
  expect(replaced.notes).toEqual([written.notes[0], tone])
  expect(eraseNote({ ...replaced, cursor: origins[1] }).notes).toEqual([tone])
})

test('补休止和落笔整次撤销，恢复光标与选择，重做后新修改清空重做记录', () => {
  const s = useComposition(true)
  s.move(0, false, 2)
  expect(s.listDrafts()).toEqual([])
  s.edit(writeNote(s.music.value, tone))
  const written = s.music.value
  s.undo()
  expect(s.music.value).toMatchObject({ cursor: 0, gap: 2, notes: [] })
  s.undo(true)
  expect(s.music.value).toEqual(written)
  s.move(1, true)
  s.edit(eraseNote(s.music.value))
  expect(s.canSave.value).toBe(false)
  s.undo()
  expect(s.music.value).toMatchObject({ selected: true, cursor: 1, notes: written.notes })
  s.edit({ beats: 3 })
  s.undo(true)
  expect(s.music.value.beats).toBe(3)
  expect(s.future.value).toEqual([])
  expect(useComposition(false).music.value).toEqual(s.music.value)
})

test('无效音高和超长谱均不覆盖草稿或占用撤销步骤', () => {
  const s = useComposition(true)
  s.edit(writeNote(s.music.value, tone))
  const saved = s.draft.value
  expect(s.edit(writeNote(s.music.value, { ...tone, midi: 128 }))).toBe(false)
  expect(s.edit({ notes: Array(80).fill({ ...tone, length: 256 }) })).toBe(false)
  expect(s.draft.value).toEqual(saved)
  expect(s.listDrafts()).toEqual([saved])
  s.undo()
  expect(s.music.value.notes).toEqual([])
})

test('草稿按最近编辑排序，损坏项不影响恢复，创建和删除不触碰原编辑器', () => {
  localStorage.setItem('studio.editor.draft', 'legacy')
  const a = { ...newComposition(), modified: 1, name: '草稿 A' }
  const b = { ...newComposition(), modified: 2, name: '草稿 B' }
  storeComposition(a)
  storeComposition(b)
  const invalid = newComposition()
  storeComposition({ ...invalid, music: { ...invalid.music, selected: true } })
  for (const fields of [{ gap: '1' }, { notes: [{ ...tone, length: '1' }] }, { tonicOctave: '5' }]) {
    const d = newComposition()
    localStorage.setItem(
      'studio.composition.v1.' + d.id,
      JSON.stringify({ ...d, music: { ...d.music, ...fields } }),
    )
  }
  localStorage.setItem('studio.composition.v1.' + newComposition().id, '{')
  expect(compositionDrafts()).toEqual([b, a])
  const s = useComposition(false)
  expect(s.draft.value).toEqual(b)
  s.remove(b.id)
  expect(s.draft.value.id).not.toBe(b.id)
  expect(s.listDrafts()).toEqual([a])
  expect(localStorage.getItem('studio.editor.draft')).toBe('legacy')
})

test('本机配额耗尽时保留内存修改和旧草稿，阻止换稿，重试后可以恢复', () => {
  const s = useComposition(true)
  s.edit(writeNote(s.music.value, tone))
  const saved = s.draft.value
  vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => {
    throw Error('quota')
  })
  s.edit(writeNote(s.music.value, rest))
  expect(s.failed.value).toBe(true)
  s.remove(saved.id)
  s.open()
  expect(s.draft.value.id).toBe(saved.id)
  expect(s.music.value.notes).toEqual([tone, rest])
  expect(s.listDrafts()).toEqual([saved])
  s.persist()
  expect(s.failed.value).toBe(false)
  expect(useComposition(false).music.value).toEqual(s.music.value)
})

test('曲库保存按作品编号去重，重入不重复写入，更新保留收藏和标签，副本独立', async () => {
  const s = useComposition(true)
  s.edit(writeNote(s.music.value, rest))
  expect(() => compositionSheet(s.draft.value)).toThrow()
  expect(await s.save('', '', false)).toBeUndefined()
  s.edit(writeNote(s.music.value, tone))
  const pending = s.save(' 片段 ', ' 练习 ', false)
  expect(s.edit({ bpm: 150 })).toBe(false)
  s.undo()
  expect(s.music.value.notes).toEqual([rest, tone])
  expect(await s.save('重复', '', false)).toBeUndefined()
  const saved = (await pending)!
  expect(saved).toMatchObject({ name: '片段', category: '练习', id: s.draft.value.id })
  expect(s.draft.value.savedAt).toBe(saved.time)
  const stored: Sheet = { ...JSON.parse(JSON.stringify(saved)), star: true, tags: ['常练'] }
  vi.mocked(getItem).mockResolvedValue(stored)
  expect(await s.save('片段', '练习', false)).toBe(stored)
  expect(putSheetIfCurrent).toHaveBeenCalledOnce()
  s.edit({ bpm: 90 })
  const updated = (await s.save('片段', '练习', false))!
  expect(updated).toMatchObject({ id: saved.id, bpm: 90, star: true, tags: ['常练'] })
  expect(updated.time).toBeGreaterThan(saved.time)
  vi.mocked(getItem).mockResolvedValue(undefined)
  const copy = (await s.save('副本', '', true))!
  expect(copy.id).not.toBe(saved.id)
  expect(s.listDrafts()).toHaveLength(2)
  expect(s.listDrafts()).toContainEqual(
    expect.objectContaining({ id: saved.id, savedAt: updated.time }),
  )
})

test('外部版本变化、作品被移除或删掉书签锚点均不覆盖，入库失败允许重试', async () => {
  const s = useComposition(true)
  s.edit(writeNote(s.music.value, tone))
  const saved = (await s.save('原稿', '原创', false))!
  s.edit(writeNote(s.music.value, rest))
  const retry = () => s.save('更新', '原创', false)
  vi.mocked(getItem).mockResolvedValueOnce({ ...saved, time: saved.time + 1 })
  await expect(retry()).rejects.toThrow('另存副本')
  await expect(retry()).rejects.toThrow('另存副本')
  const marked: Sheet = { ...saved, marks: [{ name: '书签', left: 0, right: 0, loop: true, bpm: 80 }] }
  vi.mocked(getItem).mockResolvedValueOnce(marked)
  s.move(1, true)
  s.edit(writeNote(s.music.value, { midi: 64, length: 1 }))
  s.move(0, true)
  s.edit(eraseNote(s.music.value))
  await expect(retry()).rejects.toThrow('另存副本')
  s.undo()
  s.undo()
  expect(putSheetIfCurrent).toHaveBeenCalledOnce()
  vi.mocked(getItem).mockResolvedValue(saved)
  vi.mocked(putSheetIfCurrent).mockRejectedValueOnce(Error('无法写入'))
  await expect(retry()).rejects.toThrow('无法写入')
  expect(s.saving.value).toBe(false)
  expect(s.draft.value.savedAt).toBe(saved.time)
  expect(s.music.value.notes).toEqual([tone, rest])
  expect(await retry()).toMatchObject({ id: saved.id, name: '更新' })
})

test('仅改原速也会改变评分谱本，单独改名不需要重新确认', async () => {
  const s = useComposition(true)
  s.edit(writeNote(s.music.value, tone))
  const saved = (await s.save('甲', '原创', false))!
  vi.mocked(getItem).mockResolvedValue(saved)
  vi.mocked(listPracticeReviews).mockResolvedValue([
    {} as Awaited<ReturnType<typeof listPracticeReviews>>[number],
  ])
  s.edit({ bpm: 100 })
  await expect(s.save('甲', '原创', false)).rejects.toThrow('旧评分')
  expect(putSheetIfCurrent).toHaveBeenCalledOnce()
  s.undo()
  expect(await s.save('乙', '原创', false)).toMatchObject({ name: '乙', bpm: saved.bpm })
  expect(putSheetIfCurrent).toHaveBeenLastCalledWith(expect.objectContaining({ name: '乙' }), saved)
})

test('放弃失败的修改只恢复当前草稿的最后一次写入，重开和新建互不串稿', () => {
  const s = useComposition(true)
  s.edit(writeNote(s.music.value, tone))
  const saved = s.draft.value
  const reopened = useComposition(false)
  vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
    throw Error('quota')
  })
  reopened.rename('未写入')
  reopened.edit(writeNote(reopened.music.value, rest))
  reopened.discardFailed()
  expect(reopened.failed.value).toBe(false)
  expect(reopened.draft.value).toEqual(saved)
  reopened.undo(true)
  expect(reopened.draft.value).toEqual(saved)
  reopened.open()
  reopened.edit(writeNote(reopened.music.value, rest))
  reopened.discardFailed()
  expect(reopened.music.value.notes).toEqual([])
  expect(reopened.draft.value.modified).toBe(0)
  expect(reopened.listDrafts()).toEqual([saved])
})

test('入库成功后草稿写入失败保留已存编号和练习对象，重试不新增曲谱', async () => {
  const s = useComposition(true)
  s.edit(writeNote(s.music.value, tone))
  vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => {
    throw Error('quota')
  })
  const saved = (await s.save('甲', '原创', false, 'voice'))!
  expect(s.failed.value).toBe(true)
  expect(s.message.value).toContain('曲谱已保存')
  expect(s.draft.value).toMatchObject({ id: saved.id, savedAt: saved.time, practice: 'voice' })
  vi.mocked(getItem).mockResolvedValue(saved)
  expect(await s.save('甲', '原创', false, 'voice')).toBe(saved)
  expect(putSheetIfCurrent).toHaveBeenCalledOnce()
  expect(s.failed.value).toBe(false)
  expect(useComposition(false).draft.value).toEqual(s.draft.value)
})

test('同名另存副本使用新编号，不带入旧稿的撤销历史或旧评分', async () => {
  const s = useComposition(true)
  s.edit(writeNote(s.music.value, tone))
  const saved = (await s.save('甲', '原创', false))!
  const copy = (await s.save('甲', '原创', true))!
  expect(copy.id).not.toEqual(saved.id)
  expect(copy.name).toEqual(saved.name)
  expect(putSheetIfCurrent).toHaveBeenLastCalledWith(copy, undefined)
  expect(listPracticeReviews).not.toHaveBeenCalled()
  expect(s.past.value).toEqual([])
  expect(s.listDrafts()).toHaveLength(2)
})

test('分类修改未变时间或读取后发生并发更新时不覆盖，保存中禁止切稿或改乐器', async () => {
  const s = useComposition(true)
  s.edit(writeNote(s.music.value, tone))
  const saved = (await s.save('甲', '原创', false))!
  s.edit({ bpm: 90 })
  const before = s.draft.value
  const reclassified: Sheet = { ...saved, category: '新分类' }
  vi.mocked(getItem).mockResolvedValueOnce(reclassified)
  await expect(s.save('甲', '原创', false)).rejects.toThrow('另存副本')
  expect(putSheetIfCurrent).toHaveBeenCalledOnce()
  vi.mocked(getItem).mockResolvedValueOnce(saved)
  vi.mocked(putSheetIfCurrent).mockResolvedValueOnce(false)
  const pending = s.save('甲', '原创', false)
  s.configure({ instrument: 'guitar' })
  s.open()
  s.rename('其他')
  await expect(pending).rejects.toThrow('另存副本')
  expect(putSheetIfCurrent).toHaveBeenLastCalledWith(expect.objectContaining({ bpm: 90 }), saved)
  expect(s.draft.value).toEqual(before)
  expect(s.saving.value).toBe(false)
})

test('临时曲谱用同一编辑器保存独立副本，草稿状态区分浏览、改音、未插入文字与保存', async () => {
  const original = librarySheet()
  const source = editComposition(original, false, 0)
  const s = useComposition(true, source)
  expect(s.draft.value.savedAt).toBeUndefined()
  expect(s.music.value).toMatchObject({ cursor: 0, selected: true })
  s.edit(writeNote(s.music.value, { midi: 62, length: 1 }))
  const resumed = editComposition(original, false, 0)
  expect(resumed.id).toBe(s.draft.value.id)
  expect(resumed.music.notes[0].midi).toBe(62)
  expect(editComposition({ ...original, time: original.time + 1 }, false, 0).id).not.toBe(resumed.id)
  const copy = (await s.save(original.name, original.category, false))!
  expect(copy.id).not.toBe(original.id)
  expect(s.draft.value.preview).toBeUndefined()
  expect(editComposition(original, false, 0).id).not.toBe(copy.id)
  expect(copy.parts).toEqual(original.parts)
  expect(s.draft.value.clean).toBe(true)
  s.move(0, true)
  s.configure({ instrument: 'harmonica' })
  expect(useComposition(false).draft.value.clean).toBe(true)
  s.edit(writeNote(s.music.value, { midi: 65, length: 1 }))
  expect(s.draft.value.clean).toBe(false)
  s.undo()
  expect(s.draft.value.clean).toBe(true)
  s.rename('另一首')
  expect(s.draft.value.clean).toBe(false)
  s.setRaw('1 2')
  vi.mocked(getItem).mockResolvedValue(copy)
  const saved = (await s.save('另一首', copy.category, false))!
  expect(s.draft.value.clean).toBe(false)
  expect(useComposition(false).draft.value.raw).toBe('1 2')
  vi.mocked(getItem).mockResolvedValue(saved)
  s.setRaw('')
  expect(s.draft.value.clean).toBe(true)
  expect(await s.save('另一首', copy.category, false)).toBe(saved)
  expect(useComposition(false).draft.value.clean).toBe(true)
})

test('练习原谱和草稿以原音符定位，重排、插入、重开与多次保存后仍可找回书签、换气及原选段', async () => {
  const original = {
    ...librarySheet(),
    steps: layout([tone, { ...tone, midi: 62 }, { ...tone, midi: 65 }], 4, 0),
    marks: [{ name: '末两音', left: 1, right: 2, bpm: 72, loop: true }],
    breaths: [2],
    locks: { 0: 'a', 1: 'b', 2: 'c' },
  }
  const s = useComposition(true, editComposition(original, true, 1))
  expect(s.music.value.cursor).toBe(1)
  expect(s.draft.value.clean).toBe(true)
  expect(s.edit(writeNote(s.music.value, { midi: 63, length: 5 }))).toBe(true)
  s.move(0)
  expect(s.edit(writeNote(s.music.value, { midi: 68, length: 1 }))).toBe(true)
  const reopened = useComposition(true, editComposition(original, true, 2))
  expect(reopened.draft.value.id).toBe(s.draft.value.id)
  expect(reopened.music.value).toMatchObject({ cursor: 3, selected: true })
  vi.mocked(getItem).mockResolvedValue(original)
  const first = (await reopened.save(original.name, original.category, false))!
  expect(first.steps.map((s) => s.midi)).toEqual([68, 60, 63, 63, 65])
  expect(first.marks[0]).toMatchObject({ left: 2, right: 4 })
  expect(first.breaths).toEqual([4])
  expect(first.locks).toEqual({ 1: 'a', 4: 'c' })
  expect(reopened.revision.value).toMatchObject({ first: [1, 2, 4], last: [1, 3, 4] })
  vi.mocked(getItem).mockResolvedValue(first)
  reopened.move(2, true)
  reopened.edit(writeNote(reopened.music.value, { midi: 64, length: 1 }))
  const second = (await reopened.save(first.name, first.category, false))!
  expect(second.marks[0]).toMatchObject({ left: 2, right: 3 })
  expect(second.breaths).toEqual([3])
  expect(reopened.revision.value).toMatchObject({ first: [1, 2, 3], last: [1, 2, 3] })
  expect(original.marks[0]).toMatchObject({ left: 1, right: 2 })
})

test('弱起、变拍变调与延音共用原谱节拍，音高修改保留声部、歌词与表情，时值改变重新定位练习', async () => {
  const steps = layout([tone, tone, { ...tone, midi: 62 }, { ...tone, midi: 65 }], 4, 0)
  Object.assign(steps[0], { bar: '0', tieOut: true, lyric: '字', expression: '轻' })
  for (const [i, step] of steps.entries()) {
    if (i) Object.assign(step, { bar: 'A', offset: i - 1, beats: 6, unit: 0.5, fifths: -2 })
  }
  steps[1].tieIn = true
  const original = {
    ...librarySheet(),
    bpm: 92.5,
    steps,
    marks: [{ name: '末音', left: 3, right: 3, bpm: 50, loop: true }],
  }
  const s = useComposition(true, editComposition(original, true, 1))
  expect(s.fixed.value).toBe(true)
  expect(s.plan.value.steps).toEqual(steps)
  vi.mocked(getItem).mockResolvedValue(original)
  expect(await s.save(original.name, original.category, false)).toBe(original)
  expect(putSheetIfCurrent).not.toHaveBeenCalled()
  expect(s.edit(writeNote(s.music.value, { midi: 61, length: 1 }))).toBe(true)
  expect(s.plan.value.steps[0]).toMatchObject({
    midi: 61,
    bar: '0',
    tieOut: true,
    lyric: '字',
    expression: '轻',
  })
  expect(s.plan.value.steps[1]).toMatchObject({
    midi: 61,
    bar: 'A',
    tieIn: true,
    unit: 0.5,
    beats: 6,
    fifths: -2,
    name: 'D♭4',
  })
  expect(s.edit(eraseNote(s.music.value))).toBe(false)
  expect(s.edit({ root: 63 })).toBe(false)
  s.undo()
  expect(s.plan.value.steps).toEqual(steps)
  s.undo(true)
  s.move(2, true)
  expect(s.edit(writeNote(s.music.value, { midi: 62, length: 3 }))).toBe(true)
  expect(s.plan.value.steps.map((step) => step.bar)).toEqual(['0', 'A', 'A', 'A+1', 'A+1'])
  const current = useComposition(false, undefined, s.draft.value.id)
  expect(current.fixed.value).toBe(true)
  expect(current.plan.value.steps).toEqual(s.plan.value.steps)
  const saved = (await current.save(original.name, original.category, false))!
  expect(saved.parts).toEqual(original.parts)
  expect(saved).toMatchObject({
    id: original.id,
    bpm: 92.5,
    marks: [{ left: 4, right: 4 }],
  })
  expect(current.revision.value).toMatchObject({ first: [0, 1, 2, 4], last: [0, 1, 3, 4] })
  expect(steps[1]).toMatchObject({ midi: 60, tieIn: true })
  expect(steps[2].length).toBe(1)
  const described = { ...original, introduction: '弱起小节' }
  const copy = copyComposition(described).draft
  expect(compositionSheet(copy)).toMatchObject({
    steps,
    parts: original.parts,
    marks: [],
    introduction: '弱起小节',
  })
  const selected = copyComposition(described, { left: 2, right: 3 })
  expect(selected).toMatchObject({ left: 0, right: 3 })
  expect(compositionSheet(selected.draft).parts).toBeUndefined()
  expect(compositionSheet(selected.draft)).not.toHaveProperty('introduction')
  expect(compositionSheet(selected.draft).id).not.toBe(original.id)
})

test('原谱的非整网格时值不被量化，复杂选段从零起拍，保留小节内的节拍位置和调号', () => {
  const steps = layout([{ ...tone, length: 4 }, tone, tone], 4, 0)
  Object.assign(steps[1], { length: 1 / 7, beats: 5, unit: 0.5, fifths: -2 })
  Object.assign(steps[2], { start: 4 + 1 / 7, offset: 1 / 7, beats: 5, unit: 0.5, fifths: -2 })
  const original = { ...librarySheet(), steps }
  const { draft, left, right } = copyComposition(original, { left: 2, right: 2 })
  expect([left, right]).toEqual([1, 2])
  const s = useComposition(true, draft)
  expect(s.plan.value.steps[0]).toMatchObject({
    length: 1 / 7,
    start: 0,
    beats: 5,
    unit: 0.5,
    fifths: -2,
  })
  expect(s.plan.value.steps[1].start).toBeCloseTo(1 / 7)
  expect(s.edit(writeNote(s.music.value, { midi: 61, length: 1 / 7 }))).toBe(true)
  expect(useComposition(false).plan.value.steps[0]).toMatchObject({ length: 1 / 7, name: 'D♭4' })
  expect(() => copyComposition(original, { left: 1, right: 4 })).toThrow('找不到选段')
})

test('旧版无定位信息的同版草稿只要谱面一致，也能保留书签和非数字小节号', async () => {
  const original = {
    ...librarySheet(),
    marks: [{ name: '慢练', left: 0, right: 0, bpm: 56, loop: true }],
  }
  const old = editComposition(original)
  delete old.basis
  delete old.clean
  storeComposition(old)
  const s = useComposition(true, editComposition(original, true, 0))
  expect(s.plan.value.steps[0].bar).toBe('A')
  s.edit(writeNote(s.music.value, { midi: 64, length: 1 }))
  vi.mocked(getItem).mockResolvedValue(original)
  const saved = (await s.save(original.name, original.category, false))!
  expect(saved.steps[0]).toMatchObject({ bar: 'A', midi: 64 })
  expect(saved.marks).toEqual(original.marks)
})

test('普通谱修改延音链保留时值、歌词和表情，改休止时截断圆滑线', () => {
  const steps = layout(
    [
      { ...tone, slur: '连奏起', lyric: '词' },
      { ...tone, tieIn: true, slur: '连奏', expression: '轻' },
      { ...tone, slur: '连奏止' },
    ],
    4,
    0,
  )
  const s = useComposition(true, editComposition({ ...librarySheet(), steps }, true, 1))
  expect(s.fixed.value).toBe(false)
  expect(s.edit(writeNote(s.music.value, { midi: 62, length: 1 }))).toBe(true)
  expect(s.plan.value.steps[0]).toMatchObject({ midi: 62, lyric: '词', tieOut: true })
  expect(s.plan.value.steps[1]).toMatchObject({ midi: 62, expression: '轻', tieIn: true })
  expect(s.edit(writeNote(s.music.value, { midi: null, length: 1 }))).toBe(true)
  expect(s.plan.value.steps.map((step) => step.midi)).toEqual([null, null, 60])
  expect(s.plan.value.steps.every((step) => !step.tieIn && !step.tieOut && !step.slur)).toBe(true)
})

test('五个同音书签在编辑器多次保存、重排和撤销时始终按原谱片段映射', async () => {
  const steps = layout(
    Array.from({ length: 9 }, () => tone),
    4,
    0,
  )
  const original = {
    ...librarySheet(),
    steps,
    marks: [{ name: '中间五音', left: 1, right: 5, bpm: 65, loop: true }],
  }
  const s = useComposition(true, editComposition(original, true, 3))
  let stored: Sheet = original
  vi.mocked(getItem).mockImplementation(async () => stored)
  const save = async () => {
    stored = (await s.save(stored.name, stored.category, false))!
    expect(stored.id).toBe(original.id)
    const r = s.revision.value!
    expect(r.first.length).toBe(9)
    expect(r.steps).toEqual(stored.steps)
    expect(stored.marks[0]).toMatchObject({ left: r.first[1], right: r.last[5] })
    return r
  }
  expect(s.edit(writeNote(s.music.value, { midi: 62, length: 2 }))).toBe(true)
  const first = await save()
  expect(first.first).toEqual([0, 1, 2, 3, 5, 6, 7, 8, 9])
  expect(first.last[3]).toBe(4)
  expect(stored.marks[0]).toMatchObject({ left: 1, right: 6 })
  expect(await save()).toEqual(first)
  expect(putSheetIfCurrent).toHaveBeenCalledTimes(1)
  s.move(5, true)
  expect(s.edit(writeNote(s.music.value, { midi: 64, length: 3 }))).toBe(true)
  const second = await save()
  expect(second.first[5]).toBe(6)
  expect(second.last[5]).toBe(7)
  expect(stored.marks[0]).toMatchObject({ left: 1, right: 7 })
  s.undo()
  expect(await save()).toEqual(first)
  s.undo()
  expect((await save()).first).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8])
  expect(stored.marks).toEqual(original.marks)
})

test.each([false, true])(
  '延音上的和弦主音不能改成休止，拒绝后原谱、草稿和撤销历史不变（保留小节 %s）',
  (fixed) => {
    const chord = { ...tone, chord: [64, 67] }
    const steps = layout([chord, { ...chord, tieIn: true }, tone], 4, 0)
    if (fixed)
      for (const step of steps) {
        step.unit = 0.5
        step.beats = 6
      }
    const original = { ...librarySheet(), steps }
    const s = useComposition(true, editComposition(original, true, 1))
    expect(s.fixed.value).toBe(fixed)
    const before = s.draft.value
    expect(s.edit(writeNote(s.music.value, { midi: null, length: 1 }))).toBe(false)
    expect(s.draft.value).toBe(before)
    expect(s.past.value).toEqual([])
    expect(s.plan.value.steps).toEqual(steps)
    expect(useComposition(false).plan.value.steps).toEqual(steps)
    expect(s.edit(writeNote(s.music.value, { midi: 62, length: 1 }))).toBe(true)
    expect(s.plan.value.steps.slice(0, 2)).toMatchObject([
      { midi: 62, chord: [64, 67], tieOut: true },
      { midi: 62, chord: [64, 67], tieIn: true },
    ])
    expect(original.steps[1].midi).toBe(60)
  },
)
