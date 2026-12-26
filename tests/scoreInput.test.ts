import { afterEach, expect, test, vi } from 'vitest'
import { compare, Follower, hasShortNotes, targets } from '../src/learning/follow'
import type { Step } from '../src/learning/score'
import { makeSteps } from '../src/learning/phrasing'
import { tapScoreInput } from '../src/learning/scoreInput'
import { ScoreRecording } from '../src/learning/scoreRecording'
import { limit, rate, tapInput } from '../src/learning/tape'
import type { Reading } from '../src/detector'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function setup(sampleRate = 48000, legacy = false) {
  vi.useFakeTimers()
  const stream = { getAudioTracks: () => [{ readyState: 'live' }] } as unknown as MediaStream
  const node = {
    port: { onmessage: null as null | ((e: unknown) => void), close: vi.fn() },
    onaudioprocess: null as null | ((e: unknown) => void),
    connect: vi.fn(),
    disconnect: vi.fn(),
  }
  vi.stubGlobal(
    'AudioWorkletNode',
    class {
      constructor() {
        return node
      }
    },
  )
  const context = {
    currentTime: 3,
    sampleRate,
    state: 'running',
    audioWorklet: legacy ? undefined : { addModule: async () => {} },
    createMediaStreamSource: () => ({ connect: () => node, disconnect: vi.fn() }),
    createScriptProcessor: () => node,
  }
  const ctx = context as unknown as AudioContext
  const fail = vi.fn()
  function send(index: number) {
    const frame = 3 * sampleRate + index * 2048
    const block = Float32Array.from(
      { length: 2048 },
      (_, i) => 0.15 * Math.sin((2 * Math.PI * 220 * (frame + i)) / sampleRate),
    )
    node.port.onmessage?.({ data: { frame, block } })
  }
  return { ctx, context, stream, fail, node, send }
}

test.each([44100, 48000, 96000])('批量送达的 A3 按 %i Hz 采样时钟连续推进', async (rate) => {
  const { ctx, stream, fail, send } = setup(rate)
  const read = vi.fn<(at: number, frame: Reading) => void>()
  const stop = await tapScoreInput(ctx, stream, read, fail)
  const count = Math.ceil(rate / 2048)
  vi.advanceTimersByTime(1100)
  for (let i = 0; i < count; i++) send(i)
  const frames = read.mock.calls
  expect(frames[0][0]).toBeLessThan(20)
  expect(frames.at(-1)![0]).toBeGreaterThan(940)
  for (let i = 1; i < frames.length; i++) {
    const dt = frames[i][0] - frames[i - 1][0]
    expect(dt).toBeGreaterThan(0)
    expect(dt).toBeLessThan(25)
    if (frames[i][0] > 60) expect(frames[i][1].hz).toBeCloseTo(220, 0)
  }
  stop()
  vi.advanceTimersByTime(2000)
  expect(fail).not.toHaveBeenCalled()
})

test.each([44100, 48000, 96000])(
  '评分与回放共享 %i Hz 采样时钟，批量到达时不裁掉尾音',
  async (sampleRate) => {
    const { ctx, stream, fail, send } = setup(sampleRate)
    const origin = 137.5
    const take = new ScoreRecording(origin, 500)
    const stop = await tapScoreInput(
      ctx,
      stream,
      (now) => {
        if (now >= origin + 500) stop()
      },
      fail,
      undefined,
      undefined,
      (block, startMs, hz) => take.write(block, startMs, hz),
    )
    vi.advanceTimersByTime(1100)
    for (let i = 0; i < Math.ceil(sampleRate / 2048); i++) send(i)
    vi.advanceTimersByTime(2000)
    expect(fail).not.toHaveBeenCalled()
    expect(take.complete).toBe(true)
    expect(take.audio).toHaveLength(rate / 2)
    // The selected half-second of the 220 Hz tone starts and ends at a peak.
    expect(Math.abs(take.audio![0])).toBeGreaterThan(4500)
    expect(Math.abs(take.audio!.at(-1)!)).toBeGreaterThan(4500)
  },
)

test('预备拍不录入，提前停止只保留已有采样，录满后忽略评分尾帧', () => {
  const take = new ScoreRecording(500, 1000)
  take.write(new Float32Array(rate / 2).fill(-1), 0, rate)
  expect(take.elapsed).toBe(0)
  expect(take.audio).toBeUndefined()
  take.write(new Float32Array(rate / 2).fill(0.5), 500, rate)
  expect(take.complete).toBe(false)
  expect(take.audio).toHaveLength(rate / 2)
  expect(take.audio![0]).toBe(16384)
  take.write(new Float32Array(rate).fill(0.25), 1000, rate)
  take.write(new Float32Array(rate).fill(-1), 2000, rate)
  expect(take.audio).toHaveLength(rate)
  expect(take.audio!.at(-1)).toBe(8192)
})

test('超过十分钟的评分只保留录音上限内的内容', () => {
  const take = new ScoreRecording(0, (limit + 3) * 1000)
  expect(take.limited).toBe(true)
  const second = new Float32Array(rate)
  for (let i = 0; i <= limit; i++) take.write(second, i * 1000, rate)
  expect(take.audio).toHaveLength(limit * rate)
  expect(take.complete).toBe(true)
})

test.each(['停发', '重复帧', '丢帧', '短音丢帧'])(
  '输入%s时只中断一次，迟到的采样不参与评分',
  async (action) => {
    const { ctx, stream, fail, node, send } = setup()
    const read = vi.fn()
    const stop = await tapScoreInput(
      ctx,
      stream,
      read,
      fail,
      undefined,
      undefined,
      undefined,
      action === '短音丢帧',
    )
    send(0)
    const before = read.mock.calls.length
    if (action === '停发') vi.advanceTimersByTime(1800)
    else send(action === '重复帧' ? 0 : 2)
    expect(fail).toHaveBeenCalledOnce()
    send(1)
    vi.advanceTimersByTime(2000)
    expect(fail).toHaveBeenCalledOnce()
    expect(read).toHaveBeenCalledTimes(before)
    stop()
    expect(node.port.close).toHaveBeenCalledOnce()
  },
)

test('评分预备时允许重新预热，缺口跨入评分区间则拒绝', async () => {
  const { ctx, stream, fail, send } = setup()
  const read = vi.fn()
  const stop = await tapScoreInput(ctx, stream, read, fail, undefined, (now) => now < 200)
  send(0)
  send(3)
  expect(fail).not.toHaveBeenCalled()
  expect(read.mock.calls.at(-1)![0]).toBeGreaterThan(140)
  send(5)
  expect(fail).toHaveBeenCalledOnce()
  stop()
})

test('兼容模式以输入首帧对齐，消除小幅调度抖动，同时拦截整包缺失', async () => {
  const { ctx, stream, fail, node, context } = setup(48000, true)
  const times: number[] = []
  const stop = await tapInput(ctx, stream, (_, t) => times.push(t), fail)
  const block = new Float32Array(2048)
  for (const frame of [0, 2048 + 128, 4096, 8192]) {
    context.currentTime = 3 + (frame + block.length) / ctx.sampleRate
    node.onaudioprocess!({
      playbackTime: frame ? context.currentTime + block.length / ctx.sampleRate : 0,
      inputBuffer: { getChannelData: () => block },
    })
  }
  expect(times.map((t) => Math.round((t - 3) * ctx.sampleRate))).toEqual([0, 2048, 4096])
  expect(fail).toHaveBeenCalledOnce()
  stop()
  expect(node.onaudioprocess).toBeNull()
})

test.each([2, 2.5, 3])('预备期跳帧，录音从第 %s 包开始时只检查实际覆盖范围', async (start) => {
  const { ctx, stream, fail, send } = setup()
  const downbeat = 3 + (start * 2048) / ctx.sampleRate
  const read = vi.fn()
  const stop = await tapInput(ctx, stream, read, fail, (_, to) => to <= downbeat)
  send(0)
  send(3)
  expect(fail).toHaveBeenCalledTimes(start === 3 ? 0 : 1)
  send(5)
  expect(fail).toHaveBeenCalledOnce()
  stop()
})

// Feed actual PCM through the worklet clock, pitch windows and follower,
// including a lead-in that deliberately misses both block and hop boundaries.
async function scoreTone(
  sampleRate: number,
  bpm: number,
  steps: Step[],
  tone: (time: number) => { pitch: number; gain: number } | null,
) {
  const { ctx, stream, fail, node } = setup(sampleRate)
  const right = steps.length - 1
  const follower = new Follower(steps, 0, right, bpm, 440)
  const lead = 203
  const end = lead + ((steps[right].start + steps[right].length) * 60000) / bpm
  const stop = await tapScoreInput(
    ctx,
    stream,
    (now, { hz, db }) => {
      follower.push(now - lead, hz, db)
      if (now >= end) stop()
    },
    fail,
    undefined,
    undefined,
    undefined,
    hasShortNotes(targets(steps, 0, right, bpm)),
  )
  let phase = 0
  for (let offset = 0; offset < (sampleRate * (end + 100)) / 1000; offset += 2048) {
    const block = Float32Array.from({ length: 2048 }, (_, i) => {
      const time = ((offset + i) * 1000) / sampleRate - lead
      const sample = time >= 0 && time < end - lead ? tone(time) : null
      if (!sample) return 0
      phase += (2 * Math.PI * 440 * 2 ** ((sample.pitch - 69) / 12)) / sampleRate
      return 0.15 * sample.gain * Math.sin(phase)
    })
    node.port.onmessage?.({ data: { frame: 3 * sampleRate + offset, block } })
  }
  expect(fail).not.toHaveBeenCalled()
  expect(node.port.close).toHaveBeenCalledOnce()
  return compare(steps, 0, right, bpm, 25, follower.sounds)
}

function sixteenths(
  sampleRate: number,
  bpm: number,
  notes: number[],
  played: (number | null)[] = notes,
  gap = 0,
) {
  const steps = makeSteps(notes.map((note) => [note, 0.25]))
  const duration = 15000 / bpm
  return scoreTone(sampleRate, bpm, steps, (time) => {
    const pitch = played[Math.floor(time / duration)]
    if (pitch == null || time % duration >= duration - gap) return null
    const edge = Math.min(time % duration, duration - gap - (time % duration))
    return { pitch, gain: Math.min(1, edge / 3) }
  })
}

test.each([44100, 48000, 96000])(
  '连续十六分音符在 %i Hz 下保留半音、低音和八度跳进',
  async (sampleRate) => {
    for (const bpm of [120, 150, 180]) {
      for (const notes of [
        [60, 62, 64, 65, 67, 69, 71, 72],
        [40, 42, 44, 45, 47, 49, 51, 52],
        [60, 72, 67, 72, 60, 72, 67, 72],
      ]) {
        const result = await sixteenths(sampleRate, bpm, notes)
        expect(result.notes.map((note) => note.issues)).toEqual(notes.map(() => []))
      }
    }
  },
)

test.each([44100, 48000, 96000])(
  '快速同音在 %i Hz 下需要真实重新起音，错音和漏音仍扣分',
  async (sampleRate) => {
    const same = [60, 60, 60, 60]
    expect((await sixteenths(sampleRate, 180, same, same, 18)).score).toBe(100)
    const held = await sixteenths(sampleRate, 180, same)
    expect(held.notes.filter((n) => n.issues.includes('漏音'))).toHaveLength(3)
    const errors = await sixteenths(sampleRate, 180, [60, 62, 64, 65], [60, 61, null, 65])
    expect(errors.notes.map((n) => n.issues)).toEqual([[], ['错音'], ['漏音'], []])
  },
)

test.each([44100, 48000, 96000])(
  '混合选段在 %i Hz 下的短暂跳频，两侧的模糊帧不应拆开长音',
  async (sampleRate) => {
    const s = makeSteps([
      [60, 0.25],
      [62, 2],
    ])
    const result = await scoreTone(sampleRate, 180, s, (time) => ({
      pitch: time < 15000 / 180 ? 60 : time >= 400 && time < 450 ? 67 : 62,
      gain: 1,
    }))
    expect(result.notes.map((note) => note.issues)).toEqual([[], []])
  },
)
