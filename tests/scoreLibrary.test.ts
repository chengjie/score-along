import { expect, it, vi } from 'vitest'
import { newComposition } from '../src/learning/composition'
import { makeSteps } from '../src/learning/phrasing'
import { catalog, edition, stages, study } from '../src/learning/repertoire'
import { customIntroduction, defaultIntroduction } from '../src/learning/scoreIntroduction'
import type { Sheet } from '../src/learning/scoreFiles'
import {
  filterEntries,
  filterDrafts,
  draftTitle,
  libraryDrafts,
  initialFilters,
  libraryEntries,
  rangeError,
  scoreGrade,
  type LibraryFilters,
} from '../src/learning/scoreLibrary'
import { put, saveGroup } from '../src/learning/shelf'
import { shiftedSteps } from '../src/learning/vocalSession'

vi.mock('../src/learning/shelf', () => ({ put: vi.fn(), saveGroup: vi.fn() }))

const mozart = catalog.find((work) => work.id === 'mozart')!
const saved: Sheet = {
  ...edition(mozart),
  star: true,
  category: '复习',
  tags: ['慢练'],
  marks: [{ name: '开头', left: 0, right: 3, bpm: 54, loop: true }],
}
const imported: Sheet = {
  ...edition(mozart),
  id: 'import-1',
  category: '',
  steps: makeSteps([[null, 4]]),
  bpm: 80,
}

it('内置介绍按谱例编号匹配，同名导入谱只分析当前谱面', () => {
  for (const work of catalog) {
    const text = defaultIntroduction(edition(work))
    expect(text).toContain(study[work.id][3])
    expect(text).toContain(work.guide)
  }
  const text = defaultIntroduction(imported)
  expect(text).toContain('只有休止符')
  expect(text).not.toContain(mozart.guide)
  expect(customIntroduction('  ' + text + '\n', text)).toBe('')
  expect(customIntroduction('  两句\n分开练  ', text)).toBe('两句\n分开练')
})

it('默认介绍按实际小节定位变拍和跳进，保留弱起和重复小节编号', () => {
  const steps = makeSteps([
    [60, 4],
    [72, 4],
    [null, 4],
  ])
  steps[0].bar = '0'
  steps[1].bar = '1'
  steps[2].bar = '1'
  const sheet = { ...imported, steps }
  expect(defaultIntroduction(sheet)).toMatch(/3 小节.*第 1 小节上行跳进 12 个半音/)
  steps[2].beats = 3
  expect(defaultIntroduction(sheet)).toMatch(/4\/4.*第 1 小节拍号变为 3\/4/)
  steps[2].bar = '特别长的小节编号'.repeat(100)
  expect(defaultIntroduction(sheet).length).toBeLessThan(500)
  expect(defaultIntroduction({ ...sheet, steps: [] })).toContain('还没有音符')
})

it('全部曲谱和收藏可搜索手写介绍，不混淆同名曲谱', () => {
  const entries = libraryEntries([saved, { ...imported, star: true, introduction: '第一行\n慢练换气' }])
  for (const graded of [true, false]) {
    const matches = filterEntries(entries, { ...initialFilters(), query: '慢练换气' }, graded)
    expect(matches.map((e) => e.sheet.id)).toEqual([imported.id])
  }
})

it('keeps the edition grade and recognizes only explicit difficulty categories on imports', () => {
  expect(scoreGrade({ sheet: saved, work: mozart, local: true })).toBe(mozart.grade)
  for (const category of stages) {
    expect(scoreGrade({ sheet: { ...imported, category }, local: true })).toBe(category)
  }
  for (const category of ['', '批量导入', '我的初级练习']) {
    expect(
      scoreGrade({ sheet: { ...imported, category, tags: ['高级'] }, local: true }),
    ).toBeUndefined()
  }
})

it('keeps the stored edition, its metadata and both same-name imports by id', () => {
  const local = [saved, imported, { ...imported, id: 'import-2' }]
  const before = structuredClone(local)
  const entries = libraryEntries(local)
  expect(entries).toHaveLength(catalog.length + 2)
  expect(entries.filter((e) => e.sheet.id === saved.id)).toEqual([
    { sheet: before[0], work: mozart, local: true },
  ])
  expect(entries.filter((e) => !e.work).map((e) => e.sheet)).toEqual(before.slice(1))
  expect(entries.filter((e) => e.local)).toHaveLength(3)
  expect(local).toEqual(before)
})

it('browses built-ins without adding them to local storage or favorites', () => {
  const local: Sheet[] = []
  const entries = libraryEntries(local)
  expect(filterEntries(entries, initialFilters(), true)).toHaveLength(catalog.length)
  expect(entries.some((e) => e.local)).toBe(false)
  expect(filterEntries(entries, initialFilters(), false)).toEqual([])
  expect(local).toEqual([])
  expect(put).not.toHaveBeenCalled()
  expect(saveGroup).not.toHaveBeenCalled()
})

it('shows only starred imports and editions in favorites and still filters them', () => {
  const starred = { ...imported, id: 'starred', star: true }
  const entries = libraryEntries([saved, imported, starred])
  const favorites = (filters: Partial<LibraryFilters>) =>
    filterEntries(entries, { ...initialFilters(), ...filters }, false).map((e) => e.sheet.id)
  expect(favorites({}).sort()).toEqual([saved.id, starred.id].sort())
  expect(favorites({ category: '未分类' })).toEqual([starred.id])
  expect(favorites({ query: '慢练' })).toEqual([saved.id])
})

it('includes bass parts by default and applies both pitch limits and the tempo cap inclusively', () => {
  const bass = { ...imported, id: 'bass', steps: shiftedSteps(saved.steps, -36) }
  const entries = libraryEntries([bass, imported])
  const ids = (filters: Partial<LibraryFilters>) =>
    filterEntries(entries, { ...initialFilters(), ...filters }, true).map((e) => e.sheet.id)
  expect(initialFilters()).toMatchObject({ instrument: '', low: 0, high: 127 })
  expect(ids({})).toContain(bass.id)
  // The lowered Mozart theme spans MIDI 24–33. Rests do not constrain the range.
  expect(ids({ low: 24, high: 33, speed: 80 })).toEqual([bass.id, imported.id])
  expect(ids({ low: 25, high: 33 })).toEqual([imported.id])
  expect(ids({ low: 24, high: 32 })).toEqual([imported.id])
  expect(ids({ low: 24, high: 33, speed: 79 })).toEqual([])
  expect(rangeError({ ...initialFilters(), low: 33, high: 24 })).toBeTruthy()
  expect(ids({ low: 33, high: 24 })).toEqual([])
})

it('口琴曲库按实奏 MIDI 筛选，保留能由第一孔和末孔演奏的谱面音', () => {
  const entries = [
    {
      ...imported,
      id: 'ordinary',
      steps: makeSteps([
        [48, 1],
        [85, 1],
      ]),
    },
    { ...imported, id: 'topD', steps: makeSteps([[86, 1]]) },
    {
      ...imported,
      id: 'harp',
      tonicOctave: 5 as const,
      steps: makeSteps([
        [60, 1],
        [97, 1],
      ]),
    },
  ].map((sheet) => ({ sheet, local: true }))
  const ids = (instrument: string, high: number) =>
    filterEntries(entries, { ...initialFilters(), low: 60, high, instrument }, true).map(
      (e) => e.sheet.id,
    )
  expect(ids('口琴', 97)).toEqual(['ordinary', 'harp'])
  expect(ids('口琴', 98)).toEqual(['ordinary', 'topD', 'harp'])
  expect(ids('钢琴', 97)).toEqual(['topD', 'harp'])
})

it('口琴音域筛选采用每首谱的演奏调性，其他乐器按谱面筛选', () => {
  const sheet = { ...imported, steps: makeSteps([[70, 1]], 4, -2) }
  const entries = [{ sheet, local: true }]
  const filter = { ...initialFilters(), instrument: '口琴', low: 72, high: 72 }
  const original = new Map([[sheet.id, { mode: 'original' as const, semitones: 0 }]])
  expect(filterEntries(entries, filter, true)).toEqual(entries)
  expect(filterEntries(entries, filter, true, original)).toEqual([])
  expect(filterEntries(entries, { ...filter, instrument: '钢琴' }, true)).toEqual([])
})

it('matches local categories and tags alongside the original grade and author', () => {
  const entries = libraryEntries([saved, imported])
  const matches = (category: string, query: string) =>
    filterEntries(entries, { ...initialFilters(), category, query }, true).map((e) => e.sheet.id)
  expect(matches('复习', ' 慢练 ')).toEqual([saved.id])
  expect(matches(mozart.grade, '莫扎特')).toEqual([saved.id])
  expect(matches('未分类', '莫扎特')).toEqual([])
  expect(matches('', '贝多芬')).toEqual(['edition-joy'])
})

it('草稿列表保留未入库、旧版和未插入的文字，排除已保存的编辑副本', () => {
  const unsaved = { ...newComposition(), name: '  ', modified: 30 }
  const linked = {
    ...newComposition(),
    name: '重写副歌',
    sheetId: saved.id,
    category: saved.category,
    savedAt: saved.time,
    modified: 22,
  }
  const clean = { ...linked, id: 'synced', clean: true, modified: 16 }
  const raw = { ...clean, id: 'pending', raw: '1 2', modified: 11 }
  const legacy = { ...newComposition(), name: '旧稿', legacy: true as const, modified: 4 }
  const source = [unsaved, linked, clean, raw, legacy]
  const before = structuredClone(source)
  const list = libraryDrafts(source, [saved])
  expect(list.map((r) => r.draft.id)).toEqual([unsaved.id, linked.id, raw.id, legacy.id])
  expect(draftTitle(list[0].draft)).toBe('未命名曲谱')
  expect(list[1]).toMatchObject({ sheet: saved, stale: false })
  expect(list.at(-1)?.label).toBe('旧版编辑草稿')
  expect(filterDrafts(list, '副歌').map((r) => r.draft.id)).toEqual([linked.id, raw.id])
  expect(filterDrafts(list, '慢练')).toHaveLength(2)
  expect(filterDrafts(list, '  ' + saved.name + ' ')).toHaveLength(2)
  expect(filterDrafts(list, '')).toEqual(list)
  expect(source).toEqual(before)
})

it('原谱更新、删除或改分类后保留旧草稿，匹配原谱只认编号和版本', () => {
  const original = {
    ...newComposition(),
    name: imported.name,
    sheetId: imported.id,
    category: imported.category,
    savedAt: imported.time,
  }
  const newer = { ...original, id: 'newer', savedAt: imported.time + 1 }
  const sameName = { ...original, id: 'another', sheetId: 'not-found' }
  const ownId = { ...original, id: imported.id, sheetId: undefined }
  const list = libraryDrafts(
    [newer, original, sameName, ownId],
    [{ ...imported, time: imported.time + 1 }],
  )
  expect(list.map((r) => r.stale)).toEqual([false, true, true, true])
  expect(list[2].label).toBe('原谱已移除')
  expect(libraryDrafts([ownId], [imported])[0]).toMatchObject({ sheet: imported, stale: false })
  expect(libraryDrafts([original], [{ ...imported, category: '修改分类' }])[0].stale).toBe(true)
  expect(libraryDrafts([original], [{ ...imported, tonicOctave: 5 }])[0].stale).toBe(true)
})
