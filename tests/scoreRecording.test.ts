import { afterEach, expect, test, vi } from 'vitest'
import { compare, type NoteResult } from '../src/learning/follow'
import { makeSteps } from '../src/learning/phrasing'
import { scoreExcerpt, scoreNoteClip } from '../src/learning/scoreRecording'
import { rate } from '../src/learning/tape'

afterEach(() => {
  vi.unstubAllGlobals()
})

const steps = makeSteps([
  [60, 2],
  [62, 1],
  [null, 1],
  [65, 1],
  [65, 1],
  [67, 1],
  [69, 2],
])
steps[3].tieOut = steps[4].tieIn = true
const context = { left: 1, right: 6, bpm: 120 }
const miss: NoteResult = { index: 3, delay: null, cents: null, duration: 0, score: 0, issues: ['漏音'] }

test('点谱按实奏起止回听，错音与延音都保留录音中的停顿，不带相邻音', () => {
  const { matched } = compare(steps, 1, 6, 120, 25, [
    { begin: -20, end: 390, ms: 410, midi: 62 },
    { begin: 1080, end: 2020, ms: 865, midi: 66 },
    { begin: 2030, end: 2520, ms: 490, midi: 67 },
  ])
  const take = { ...context, matched }
  const clip = (index: number) => scoreNoteClip(steps, index, take, 3.5)
  expect(clip(0)).toBeUndefined()
  expect(clip(1)).toEqual({ index: 1, from: 0, to: 0.39 })
  expect(clip(2)).toEqual({ index: 2, from: 0.5, to: 1 })
  expect(clip(3)).toEqual({ index: 3, from: 1.08, to: 2.02 })
  expect(clip(4)).toEqual({ index: 4, from: 1.08, to: 2.02 })
  expect(clip(5)).toEqual({ index: 5, from: 2.03, to: 2.52 })
  expect(clip(6)).toEqual({ index: 6, from: 2.5, to: 3.5 })
  expect(scoreNoteClip(steps, 3, take, 1.04)).toBeUndefined()
  expect(scoreNoteClip(steps, 3, take, 1.25)?.to).toBe(1.25)
  expect(scoreNoteClip(steps, 4, take, 1.25)).toBeUndefined()
  expect(scoreNoteClip(steps, 1, take, 0)).toBeUndefined()
})

test('从延音中段开始录音，点击首音不向选段之前回溯', () => {
  const { matched } = compare(steps, 4, 5, 120, 25, [{ begin: 45, end: 460, ms: 415, midi: 65 }])
  const take = { left: 4, right: 5, bpm: 120, matched }
  expect(scoreNoteClip(steps, 4, take, 1)).toEqual({ index: 4, from: 0.045, to: 0.46 })
})

test('片段按录音时的速度和选段起点定位，合并完整延音并保留前后一拍', () => {
  expect(scoreExcerpt(steps, miss, context, 3.5)).toEqual({ index: 3, from: 0.5, to: 2.5 })
  expect(scoreExcerpt(steps, { ...miss, delay: -250, duration: 1750 }, context, 3.5)).toEqual({
    index: 3,
    from: 0.25,
    to: 3,
  })
  const extra = { ...miss, index: 2, issues: ['多奏'] }
  expect(scoreExcerpt(steps, extra, context, 3.5)).toEqual({ index: 2, from: 0, to: 1.5 })
  expect(scoreExcerpt(steps, { ...extra, index: 4 }, context, 3.5)).toEqual({
    index: 4,
    from: 1,
    to: 2.5,
  })
})

test('未录音、截断的尾部和录音上限以外的音不能回听', () => {
  expect(scoreExcerpt(steps, miss, context, 0)).toBeUndefined()
  expect(scoreExcerpt(steps, miss, context, 1)).toBeUndefined()
  expect(scoreExcerpt(steps, miss, context, 1.5)?.to).toBe(1.5)
  expect(scoreExcerpt(steps, miss, { ...context, left: 4 }, 2)).toBeUndefined()
  const capped = makeSteps([
    [60, 1200],
    [62, 2],
  ])
  expect(
    scoreExcerpt(capped, { ...miss, index: 1 }, { left: 0, right: 1, bpm: 120 }, 600),
  ).toBeUndefined()
})

test('切换片段只回放目标采样，切回整段保留原始录音并释放上一个播放器', async () => {
  const sources: string[] = []
  const pause = vi.fn()
  vi.stubGlobal(
    'Audio',
    class {
      src = ''
      pause = pause
      play() {
        sources.push(this.src)
      }
      removeAttribute() {}
    },
  )
  vi.stubGlobal('localStorage', { getItem: () => null })
  const { usePracticeRecording } = await import('../src/learning/usePracticeRecording')
  const take = usePracticeRecording()
  const write = take.startScore(
    { id: 'sample', title: '测试', range: '第 1 小节', bpm: 120, guided: false },
    1000,
    3000,
  )
  const input = new Float32Array(3 * rate)
  input.fill(0.25, rate, rate * 2)
  write(input, 1000, rate)
  take.finish()
  const part = { index: 3, from: 1, to: 2 }
  await take.replay(part)
  expect(take.state.replayIndex).toBe(3)
  const clip = await (await fetch(sources[0])).arrayBuffer()
  expect(clip.byteLength).toBe(44 + rate * 2)
  expect(new DataView(clip).getInt16(44, true)).toBe(8192)
  await take.replay({ index: 4, from: 2, to: 3 })
  expect(take.state.replayIndex).toBe(4)
  await take.replay()
  expect(take.state.replayIndex).toBeNull()
  expect((await (await fetch(sources[2])).arrayBuffer()).byteLength).toBe(44 + rate * 6)
  await take.replay()
  expect(pause).toHaveBeenCalledTimes(3)
  expect(take.state.replaying).toBe(false)
  expect(take.state.seconds).toBe(3)
  take.cueNote(part)
  expect(sources).toHaveLength(4)
  expect(take.state.replayIndex).toBe(3)
  take.cueNote(part)
  expect(sources).toHaveLength(5)
  expect(sources[4]).not.toBe(sources[3])
  expect(take.stopReplay()).toBe(true)
  expect(take.stopReplay()).toBe(false)
  take.cueNote({ index: 1, from: 0, to: 1 })
  take.cueNote(part)
  expect(sources).toHaveLength(7)
  expect(pause).toHaveBeenCalledTimes(6)
  const single = new DataView(await (await fetch(sources[6])).arrayBuffer())
  expect(single.getInt16(44, true)).toBe(0)
  expect(single.getInt16(244, true)).toBe(8192)
  expect(single.getInt16(single.byteLength - 2, true)).toBe(0)
  take.stopNote()
  await take.replay()
  const original = new DataView(await (await fetch(sources[7])).arrayBuffer())
  expect(original.getInt16(44 + 2 * rate, true)).toBe(8192)
  take.clear()
})
