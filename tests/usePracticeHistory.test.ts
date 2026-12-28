import { afterEach, expect, onTestFinished, test, vi } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { makeSteps } from '../src/learning/phrasing'
import { scoreVersion } from '../src/learning/practiceReview'
import type { Sheet } from '../src/learning/scoreFiles'
import { getItem, put, removePracticeReviews, removeScoreWithReviews } from '../src/learning/shelf'
import { rate } from '../src/learning/tape'
import { usePracticeHistory, type CompletedReview } from '../src/learning/usePracticeHistory'

vi.mock('../src/learning/shelf', () => ({
  put: vi.fn(),
  getItem: vi.fn(),
  listPracticeReviews: vi.fn(async () => []),
  removePracticeReviews: vi.fn(),
  removeScoreWithReviews: vi.fn(),
}))
afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

const first: Sheet = {
  id: 'a',
  kind: 'sheet',
  name: '测试',
  bpm: 60,
  time: 1,
  star: false,
  category: '',
  marks: [],
  steps: makeSteps([[60, 1]]),
}
const other = { ...first, id: 'b', steps: makeSteps([[64, 1]]) }
const result: CompletedReview = {
  sheet: first.id,
  instrument: 'piano',
  mode: '标准跟谱',
  left: 0,
  right: 0,
  bpm: 60,
  a4: 440,
  tolerance: 25,
  topD: false,
  score: 100,
  notes: [{ index: 0, score: 100, issues: [], delay: 0, cents: 0, duration: 1000 }],
}

async function setup() {
  const prefs = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => prefs.get(k) ?? null,
    setItem: (k: string, v: string) => prefs.set(k, v),
    removeItem: (k: string) => prefs.delete(k),
  })
  const { usePracticeRecording } = await import('../src/learning/usePracticeRecording')
  const take = usePracticeRecording()
  const sheet = shallowRef(first)
  const canStore = ref(true)
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const book = scope.run(() => usePracticeHistory(sheet, canStore, take))!
  async function select(s: Sheet) {
    sheet.value = s
    await nextTick()
  }
  return { book, take, select, canStore }
}

test.each(['评分', '录音'])('手动先存%s只写一项，两项都保存后按同一遍的编号关联', async (order) => {
  const { book, take } = await setup()
  take.startScore({ id: first.id, title: first.name, range: '选段', bpm: 60, guided: false }, 0, 1000)(
    new Float32Array(rate),
    0,
    rate,
  )
  take.finish()
  book.finish(result)
  expect(put).not.toHaveBeenCalled()
  if (order === '评分') {
    await book.save()
    expect(book.saved[0].tape).toBeUndefined()
    vi.mocked(getItem).mockResolvedValue(book.saved[0])
  } else {
    await take.save(first.id)
    expect(book.saved).toHaveLength(0)
  }
  expect(put).toHaveBeenCalledOnce()
  if (order === '评分') await take.save(first.id)
  else await book.save()
  await vi.waitFor(() => expect(book.busy).toBe(false), { interval: 1 })
  const { tapeId, reviewId } = take.state
  expect(put).toHaveBeenCalledWith(expect.objectContaining({ kind: 'tape', id: tapeId, reviewId }))
  expect(book.saved).toMatchObject([{ kind: 'practiceReview', id: reviewId, tape: tapeId }])
  expect(put).toHaveBeenCalledWith(book.saved[0])
  expect(book.saved[0]).not.toHaveProperty('audio')
  expect(book.recorded).toBe(true)
  vi.mocked(put).mockClear()
  await book.save()
  expect(put).not.toHaveBeenCalled()
})

test('自动记录只对已入库的本曲下一遍生效，单条删除保留开关，清空关闭', async () => {
  const { book, select, canStore } = await setup()
  canStore.value = false
  book.toggle(true)
  book.finish(result)
  await book.save()
  expect(book.enabled).toBe(false)
  canStore.value = true
  book.toggle(true)
  expect(put).not.toHaveBeenCalled()
  await select(other)
  expect(book.enabled).toBe(false)
  await select(first)
  expect(book.enabled).toBe(true)
  book.finish(result)
  book.finish({ ...result, bpm: 65 })
  await vi.waitFor(() => expect(book.busy).toBe(false), { interval: 1 })
  const ids = vi.mocked(put).mock.calls.map(([row]) => row.id)
  expect(new Set(ids).size).toBe(2)
  expect(book.saved.map((row) => row.bpm)).toEqual([65, 60])
  expect(book.latest?.id).toBe(ids[1])
  await book.erase(ids[0])
  expect(removePracticeReviews).toHaveBeenCalledWith(first.id, ids[0])
  expect(book.saved.map((row) => row.id)).toEqual([ids[1]])
  expect(book.enabled).toBe(true)
  await book.erase()
  expect(book.saved).toEqual([])
  expect(book.latest).toBeUndefined()
  expect(book.live).toBeUndefined()
  expect(book.enabled).toBe(false)
})

test('写入失败后可重试同一遍，清空失败保留评分和自动记录', async () => {
  const { book } = await setup()
  book.finish(result)
  const id = book.latest?.id
  vi.mocked(put).mockRejectedValueOnce(Error('full'))
  expect(await book.save()).toBe(false)
  expect(book.error).toBeTruthy()
  expect(book.recorded).toBe(false)
  expect(await book.save()).toBe(true)
  expect(book.error).toBe('')
  book.toggle(true)
  vi.mocked(removePracticeReviews).mockRejectedValueOnce(Error('abort'))
  expect(await book.erase()).toBe(false)
  expect(book.saved).toMatchObject([{ id }])
  expect(book.enabled).toBe(true)
})

test('切歌后完成的保存仍属于原曲，不覆盖新曲的评分和版本', async () => {
  const { book, select } = await setup()
  book.finish(result)
  const writing = book.save()
  await select(other)
  book.finish({ ...result, sheet: other.id })
  book.finish(result)
  await book.open()
  expect(await writing).toBe(true)
  expect(put).toHaveBeenCalledWith(
    expect.objectContaining({ sheet: first.id, version: await scoreVersion(first) }),
  )
  expect(book.saved).toEqual([])
  expect(book.live).toMatchObject({ sheet: other.id, version: await scoreVersion(other) })
  expect(book.recorded).toBe(false)
})

test.each(['erase', 'eraseSheet'] as const)('%s 后立即切歌，只关闭原曲的自动记录', async (action) => {
  const { book, select } = await setup()
  book.toggle(true)
  const clearing = book[action]()
  await select(other)
  book.toggle(true)
  expect(await clearing).toBe(true)
  expect(book.enabled).toBe(true)
  await select(first)
  expect(book.enabled).toBe(false)
  await select(other)
  expect(book.enabled).toBe(true)
})

test('从曲库删除另一首谱时按确认的版本操作，保留当前曲目的自动记录和成绩', async () => {
  const { book, select } = await setup()
  await select(other)
  book.toggle(true)
  await select(first)
  book.toggle(true)
  book.finish(result)
  await book.open()
  expect(await book.eraseLibrarySheet(other)).toBe(true)
  expect(removeScoreWithReviews).toHaveBeenCalledWith(other.id, other)
  expect(book.enabled).toBe(true)
  expect(book.live?.sheet).toBe(first.id)
  await select(other)
  expect(book.enabled).toBe(false)
})
