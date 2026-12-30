import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { analyzeVocal, vocalCapabilities, NoVocalMelody } from '../src/learning/vocalNative'
import { validCorrection } from '../src/learning/vocalImport'

// All IPC, device and model output is simulated in memory.
const { invoke, isTauri } = vi.hoisted(() => ({
  invoke: vi.fn<(cmd: string, args?: unknown, options?: unknown) => Promise<unknown>>(),
  isTauri: vi.fn(() => true),
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri }))

class MemoryBuffer {
  sampleRate: number
  length: number
  numberOfChannels: number
  duration: number
  data: Float32Array[]
  constructor({ sampleRate, length, numberOfChannels = 1 }: AudioBufferOptions) {
    this.sampleRate = sampleRate
    this.length = length
    this.duration = length / sampleRate
    this.numberOfChannels = numberOfChannels
    this.data = Array.from({ length: numberOfChannels }, () => new Float32Array(length))
  }
  getChannelData(i: number) {
    return this.data[i]
  }
}

const chunk = 131072
const source = (length = 44100, channels = 1) =>
  new AudioBuffer({ sampleRate: 44100, length, numberOfChannels: channels })
const calls = (cmd: string) => invoke.mock.calls.filter(([op]) => op === cmd)
const note = { start: 0.1, end: 0.3, midi: 69 }
const result = { notes: [note], track: [], leadFrames: 16000, detail: '校准' }
const track = Array.from({ length: 100 }, (_, i) => [i / 100, 69, 1])
const request = (
  input = source(),
  mode: 'mix' | 'dry' = 'dry',
  controller = new AbortController(),
  update = vi.fn(),
) => analyzeVocal(input, mode, 440, controller.signal, update)

type Replies = Record<string, (args: unknown) => unknown>
function responses(overrides: Replies = {}) {
  const handlers: Replies = {
    vocal_begin: () => null,
    vocal_chunk: () => null,
    vocal_cancel: () => null,
    vocal_analyze: () => result,
    vocal_progress: () => [0.5, '识别旋律'],
    vocal_preview: (args) => new Float32Array((args as { frames: number }).frames).buffer,
    ...overrides,
  }
  invoke.mockImplementation(async (cmd, args) => handlers[cmd](args))
}
function deferred() {
  let finish!: (data: unknown) => void
  const wait = new Promise((resolve) => {
    finish = resolve
  })
  return { wait, finish }
}
beforeEach(() => {
  vi.stubGlobal('AudioBuffer', MemoryBuffer)
  vi.useFakeTimers()
  responses()
})
afterEach(() => {
  invoke.mockReset()
  isTauri.mockReset()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('本地增强分析桥接', () => {
  it('浏览器、缺少模型、查询异常均能判断增强能力', async () => {
    isTauri.mockReturnValueOnce(false)
    const absent = { mdx: false, game: false, full: false, tiny: false }
    expect(await vocalCapabilities()).toMatchObject(absent)
    expect(invoke).not.toHaveBeenCalled()
    invoke.mockResolvedValueOnce({ ...absent, reason: '未安装' })
    expect(await vocalCapabilities()).toEqual({ ...absent, reason: '未安装' })
    invoke.mockRejectedValueOnce(Error('未连接'))
    expect(await vocalCapabilities()).toMatchObject({ ...absent, reason: '未能检查本机模型' })
    expect(calls('vocal_capabilities')).toHaveLength(2)
  })
  it('输入采样率、声道和长度先校验，不启动原生任务', async () => {
    for (const bad of [
      { sampleRate: 48000 },
      { numberOfChannels: 0 },
      { numberOfChannels: 3 },
      { length: 0 },
      { length: 44100 * 600 + 1 },
    ]) {
      const input = { length: 44100, sampleRate: 44100, numberOfChannels: 1, ...bad } as AudioBuffer
      await expect(request(input)).rejects.toThrow(/44.1 kHz/)
    }
    expect(invoke).not.toHaveBeenCalled()
  })
  it('大块立体声数据按帧偏移交错传递，保留最后一帧和任务编号', async () => {
    const input = source(chunk + 1, 2)
    input.getChannelData(0).set([0.5, 0.25])
    input.getChannelData(1).set([-0.75, -0.25])
    input.getChannelData(0)[chunk] = 0.375
    input.getChannelData(1)[chunk] = -0.125
    const { lead, notes } = await request(input)
    expect(lead).toBeUndefined()
    expect(notes).toEqual([note])
    const { id } = calls('vocal_begin')[0][1] as { id: string }
    expect(id).toBeTruthy()
    expect(calls('vocal_begin')[0][1]).toEqual({ id, mode: 'dry', frames: chunk + 1 })
    const parts = calls('vocal_chunk')
    expect(parts).toHaveLength(2)
    for (const [i, [, bytes, options]] of parts.entries()) {
      expect(options).toEqual({ headers: { 'x-vocal-id': id, 'x-vocal-offset': String(i * chunk) } })
      expect(bytes).toBeInstanceOf(Uint8Array)
      const view = new DataView((bytes as Uint8Array).buffer)
      expect(view.byteLength).toBe((i ? 1 : chunk) * 8)
      const expected = i ? [0.375, -0.125] : [0.5, -0.75, 0.25, -0.25]
      expect(expected.map((_, j) => view.getFloat32(4 * j, true))).toEqual(expected)
    }
    expect(invoke).toHaveBeenCalledWith('vocal_analyze', { id })
    expect(invoke).toHaveBeenLastCalledWith('vocal_cancel', { id })
    expect(calls('vocal_preview')).toHaveLength(0)
  })
  it('单声道双路传输，16 kHz 试听分块拼接，边界时长正确', async () => {
    const input = source(9 * 44100)
    input.getChannelData(0)[0] = 0.25
    responses({
      vocal_analyze: () => ({ ...result, leadFrames: 9 * 16000 }),
      vocal_preview: (args) => {
        const { start, frames } = args as { start: number; frames: number }
        return new Float32Array(frames).fill(start ? 0.25 : 0.125).buffer
      },
    })
    const update = vi.fn()
    const { lead } = await request(input, 'mix', undefined, update)
    const bytes = calls('vocal_chunk')[0][1] as Uint8Array
    expect([...new Float32Array(bytes.buffer, 0, 2)]).toEqual([0.25, 0.25])
    expect(lead).toMatchObject({ sampleRate: 16000, numberOfChannels: 1, length: 144000, duration: 9 })
    const pcm = lead!.getChannelData(0)
    expect([pcm[0], pcm[chunk - 1], pcm[chunk], pcm.at(-1)]).toEqual([0.125, 0.125, 0.25, 0.25])
    expect(calls('vocal_preview').map(([, args]) => args)).toMatchObject([
      { start: 0, frames: chunk },
      { start: chunk, frames: 144000 - chunk },
    ])
    const fractions = update.mock.calls.map(([fraction]) => fraction)
    expect(fractions).toEqual([...fractions].sort((a, b) => a - b))
    expect(fractions.at(-1)).toBe(1)
  })
  it('拒绝时间轴不完整和片段短读，释放分析任务', async () => {
    responses({ vocal_analyze: () => ({ ...result, leadFrames: 15990 }) })
    await expect(request(source(), 'mix')).rejects.toThrow(/时间轴/)
    expect(calls('vocal_preview')).toHaveLength(0)
    responses({ vocal_preview: () => new Float32Array(15999).buffer })
    await expect(request(source(), 'mix')).rejects.toThrow(/片段/)
    expect(calls('vocal_cancel')).toHaveLength(2)
  })
  it('按分离后的预览识别同音再起，保留连续的原混音和模型边界', async () => {
    const original = source()
    original.getChannelData(0).fill(0.4)
    const preview = new Float32Array(16000).fill(0.35)
    preview.fill(0.035, 7040, 8000)
    const held = { start: 0.1, end: 0.9, midi: 69 }
    responses({
      vocal_analyze: () => ({ ...result, notes: [held], track }),
      vocal_preview: () => preview.buffer,
    })
    const { notes } = await request(original, 'mix')
    expect(notes).toMatchObject([
      { ...held, end: 0.5 },
      { ...held, start: 0.5 },
    ])
    expect(held).toEqual({ start: 0.1, end: 0.9, midi: 69 })
    expect(original.getChannelData(0)[7040]).toBeCloseTo(0.4)
  })
  it('可选稀疏复核复用同一任务，第二模型不可用时保留主旋律及原唱细节', async () => {
    const original = source()
    original.getChannelData(0).fill(0.4)
    const preview = new Float32Array(16000).fill(0.35)
    const held = { start: 0.1, end: 0.9, midi: 69 }
    responses({
      vocal_analyze: () => ({ ...result, notes: [held], track }),
      vocal_preview: () => preview.buffer,
      vocal_witness: () => Promise.reject('模型不可用'),
    })
    const verified = await request(original, 'mix')
    const id = (calls('vocal_begin')[0][1] as { id: string }).id
    expect(calls('vocal_witness')).toHaveLength(1)
    expect(calls('vocal_witness')[0][1]).toMatchObject({ id, ticks: expect.any(Array) })
    expect(calls('vocal_cancel')[0][1]).toEqual({ id })
    expect(verified.original?.notes).toMatchObject([held])
    expect(verified.notes).toMatchObject([held])
    expect(verified.notes[0].risk).not.toBe('pass')
  })
  it('分离后没有人声与模型执行失败可区分，不会把伴奏当成人声重试', async () => {
    for (const reason of ['未检测到可分析的人声', '未识别到稳定的演唱音符']) {
      responses({ vocal_analyze: () => Promise.reject(reason) })
      await expect(request(source(), 'mix')).rejects.toBeInstanceOf(NoVocalMelody)
    }
    responses({ vocal_analyze: () => ({ ...result, notes: [], track: [] }) })
    await expect(request(source(), 'mix')).rejects.toBeInstanceOf(NoVocalMelody)
    responses({ vocal_analyze: () => Promise.reject('模型加载失败') })
    await expect(request(source(), 'mix')).rejects.not.toBeInstanceOf(NoVocalMelody)
    expect(calls('vocal_cancel')).toHaveLength(4)
  })
  it('结果为空、模型载入失败均报错，释放失败不覆盖原始错误', async () => {
    responses({ vocal_analyze: () => ({ ...result, notes: [] }) })
    await expect(request()).rejects.toThrow(/稳定旋律/)
    responses({
      vocal_analyze: () => {
        throw Error('模型加载失败')
      },
      vocal_cancel: () => {
        throw Error('已释放')
      },
    })
    await expect(request()).rejects.toThrow(/模型加载失败/)
    expect(calls('vocal_cancel')).toHaveLength(2)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('部分区间失败', () => {
  it('仅填补缺失区间，保留原有起音与休止，补充音符标为待核对', async () => {
    const failed = [
      [0.6, 0.8],
      [0.15, 0.4],
      [0.35, 0.5],
    ]
    responses({ vocal_analyze: () => ({ ...result, track, failed }) })
    const { notes } = await request()
    expect(notes.map((n) => [n.start, n.end, n.confidence])).toEqual([
      [0.1, 0.3, 1],
      [0.3, 0.5, 0.5],
      [0.6, 0.8, 0.5],
    ])
    expect(notes.every((n, i) => validCorrection(notes, i, n, 1))).toBe(true)
  })
  it('无已识别音符且只有局部失败时，其他时间段仍是休止', async () => {
    responses({ vocal_analyze: () => ({ ...result, track, notes: [], failed: [[0.4, 0.7]] }) })
    expect((await request()).notes).toEqual([{ start: 0.4, end: 0.7, midi: 69, confidence: 0.5 }])
  })
  it('仅有轨迹且未声明缺失区间时，保留完整识别结果', async () => {
    responses({ vocal_analyze: () => ({ ...result, track, notes: [] }) })
    expect((await request()).notes).toEqual([{ start: 0, end: 1, midi: 69, confidence: 1 }])
  })
})

describe('取消、延迟与进度', () => {
  it('预先取消时不访问原生桥接', async () => {
    const ctl = new AbortController()
    ctl.abort()
    await expect(request(source(), 'dry', ctl)).rejects.toMatchObject({ name: 'AbortError' })
    expect(invoke).not.toHaveBeenCalled()
  })
  it.each(['vocal_begin', 'vocal_chunk', 'vocal_analyze', 'vocal_preview'])(
    '%s 未返回时取消，丢弃迟到结果与进度',
    async (cmd) => {
      const ctl = new AbortController(),
        update = vi.fn()
      const late = deferred()
      responses({ [cmd]: () => late.wait })
      const job = request(source(), 'mix', ctl, update)
      await vi.advanceTimersByTimeAsync(0)
      expect(calls(cmd)).toHaveLength(1)
      const before = update.mock.calls.length
      ctl.abort()
      late.finish(cmd === 'vocal_preview' ? new Float32Array(16000).buffer : result)
      await expect(job).rejects.toMatchObject({ name: 'AbortError' })
      expect(update).toHaveBeenCalledTimes(before)
      expect(calls('vocal_cancel').length).toBeGreaterThan(0)
      expect(vi.getTimerCount()).toBe(0)
    },
  )
  it('轮询不会并发，过时响应不覆盖完成状态', async () => {
    const done = deferred(),
      poll = deferred(),
      update = vi.fn()
    let first = true
    responses({
      vocal_analyze: () => done.wait,
      vocal_progress: () => {
        if (!first) return poll.wait
        first = false
        return [0.5, '核对中']
      },
    })
    const job = request(source(), 'dry', undefined, update)
    await vi.advanceTimersByTimeAsync(1000)
    expect(calls('vocal_progress')).toHaveLength(2)
    expect(update).toHaveBeenLastCalledWith(0.51, '核对中')
    done.finish(result)
    await job
    poll.finish([1, '迟到'])
    await vi.advanceTimersByTimeAsync(1000)
    expect(update).toHaveBeenLastCalledWith(0.94, '核对音符')
    expect(vi.getTimerCount()).toBe(0)
  })
})
