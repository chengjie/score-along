import { expect, it, vi } from 'vitest'
import { makeSteps } from '../src/learning/phrasing'
import { catalog, edition, stages } from '../src/learning/repertoire'
import type { Sheet } from '../src/learning/scoreFiles'
import {
  filterEntries,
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

it('matches local categories and tags alongside the original grade and author', () => {
  const entries = libraryEntries([saved, imported])
  const matches = (category: string, query: string) =>
    filterEntries(entries, { ...initialFilters(), category, query }, true).map((e) => e.sheet.id)
  expect(matches('复习', ' 慢练 ')).toEqual([saved.id])
  expect(matches(mozart.grade, '莫扎特')).toEqual([saved.id])
  expect(matches('未分类', '莫扎特')).toEqual([])
  expect(matches('', '贝多芬')).toEqual(['edition-joy'])
})
