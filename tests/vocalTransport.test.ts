import { afterEach, describe, expect, it, vi } from 'vitest'
import { rate, tapInput } from '../src/learning/tape'
import { VocalTransport, type VocalAction } from '../src/learning/vocalTransport'

// Keep the permission, cancellation and cleanup paths real, with no system audio.
const invoke = vi.hoisted(() => vi.fn<() => Promise<number[]>>())
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke }))
vi.mock('../src/learning/demo', () => ({ prepareDemo: async () => ({ schedule: vi.fn() }) }))
vi.mock('../src/learning/studio', () => ({ latency: () => 0 }))
vi.mock(import('../src/learning/tape'), async (original) => ({
  ...(await original()),
  tapInput: vi.fn(),
}))
afterEach(() => {
  vi.useRealTimers()
  invoke.mockReset()
  vi.unstubAllGlobals()
})

function setup(record = true, neural = false, action: VocalAction = 'sing', duration = 1) {
  const track = {
    readyState: 'live',
    muted: false,
    getSettings: () => ({ deviceId: 'mic' }),
    onended: null as null | (() => void),
    onmute: null as null | (() => void),
    stop: vi.fn(),
  }
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] }
  const getUserMedia = vi.fn(async (_options: MediaStreamConstraints) => stream)
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  const ctx = {
    sampleRate: 48000,
    currentTime: 0,
    state: 'running',
    destination: {},
    resume: async () => {},
    close: vi.fn(async () => {
      ctx.state = 'closed'
    }),
    createGain: () => ({ gain: { value: 1 }, connect: vi.fn() }),
  }
  vi.stubGlobal(
    'AudioContext',
    class {
      constructor() {
        return ctx
      }
    },
  )
  vi.stubGlobal('performance', { now: () => ctx.currentTime * 1000 })
  const cancel = vi.fn()
  // Retain the callback to simulate an already dispatched frame after cancellation.
  let frame: () => void
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => {
    frame = f
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', cancel)
  function tick(time: number) {
    ctx.currentTime = time
    frame()
  }
  const detach = vi.fn()
  const tap = vi.mocked(tapInput).mockReset().mockResolvedValue(detach)
  const feed = (at: number, data = new Float32Array(1024)) => tap.mock.calls[0][2](data, at)
  const events = { move: vi.fn(), frame: vi.fn(), finish: vi.fn(), failure: vi.fn() }
  const detector = vi.fn()
  const transport = new VocalTransport(
    {
      action,
      neural,
      steps: [
        {
          bar: '1',
          start: 0,
          length: 2,
          offset: 0,
          midi: 69,
          name: 'A4',
          unit: 1,
          tieIn: false,
          tieOut: false,
          slur: '',
        },
      ],
      start: 0,
      end: duration,
      left: 0,
      right: 0,
      bpm: 120,
      a4: 440,
      device: 'mic',
      record,
    },
    { ...events, detector },
  )
  return {
    track,
    stream,
    getUserMedia,
    ctx,
    tick,
    cancel,
    detach,
    tap,
    feed,
    events,
    detector,
    transport,
  }
}

describe('演唱麦克风启动与取消', () => {
  it('等待授权时取消，迟到的全部轨道立即关闭，不采集也不评分', async () => {
    const { stream, transport, getUserMedia, track, tap, events, ctx } = setup()
    const other = { ...track, stop: vi.fn() }
    stream.getTracks = () => [track, other]
    let allow!: (s: typeof stream) => void
    getUserMedia.mockImplementation(
      () =>
        new Promise((resolve) => {
          allow = resolve
        }),
    )
    const pending = transport.start()
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce(), { interval: 1 })
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: {
        deviceId: { exact: 'mic' },
        autoGainControl: false,
        noiseSuppression: false,
        echoCancellation: false,
      },
    })
    transport.stop()
    expect(ctx.close).toHaveBeenCalledOnce()
    allow(stream)
    await pending
    expect(track.stop).toHaveBeenCalledOnce()
    expect(other.stop).toHaveBeenCalledOnce()
    expect(tap).not.toHaveBeenCalled()
    for (const event of Object.values(events)) expect(event).not.toHaveBeenCalled()
  })
  it.each([
    ['NotAllowedError', /未获授权/],
    ['NotFoundError', /无法连接麦克风/],
  ] as const)('麦克风请求失败 %s 时报告原因并关闭音频上下文', async (name, reason) => {
    const { getUserMedia, transport, events, ctx, tap } = setup()
    getUserMedia.mockRejectedValue(Object.assign(new Error(), { name }))
    await transport.start()
    expect(events.failure).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(reason))
    expect(ctx.close).toHaveBeenCalledOnce()
    expect(tap).not.toHaveBeenCalled()
    expect(events.finish).not.toHaveBeenCalled()
  })
  it('已经取消的授权请求被拒绝时不再上报错误', async () => {
    const { getUserMedia, transport, ctx, events } = setup()
    let deny!: (error: Error) => void
    getUserMedia.mockImplementation(
      () =>
        new Promise((_, reject) => {
          deny = reject
        }),
    )
    const pending = transport.start()
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce(), { interval: 1 })
    transport.stop()
    deny(Object.assign(new Error(), { name: 'NotAllowedError' }))
    await pending
    expect(ctx.close).toHaveBeenCalledOnce()
    expect(events.failure).not.toHaveBeenCalled()
    expect(events.finish).not.toHaveBeenCalled()
  })
  it.each(['无音轨', '轨道已结束', '选择的设备不符'])('%s 时释放流，不启动评分', async (reason) => {
    const { stream, track, transport, events, ctx, tap } = setup()
    if (reason === '无音轨') stream.getAudioTracks = () => []
    if (reason === '轨道已结束') track.readyState = 'ended'
    if (reason === '选择的设备不符') track.getSettings = () => ({ deviceId: 'other' })
    await transport.start()
    expect(events.failure).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('输入设备不可用'))
    expect(ctx.close).toHaveBeenCalledOnce()
    expect(track.stop).toHaveBeenCalledOnce()
    expect(tap).not.toHaveBeenCalled()
    expect(events.finish).not.toHaveBeenCalled()
  })
  it('连接时已静音的设备不参与演唱评分', async () => {
    vi.useFakeTimers()
    const { track, transport, events, tap } = setup()
    track.muted = true
    const opening = transport.start()
    await vi.advanceTimersByTimeAsync(1900)
    await opening
    expect(events.failure).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('静音'))
    expect(track.stop).toHaveBeenCalledOnce()
    expect(tap).not.toHaveBeenCalled()
  })
  it('等待采集节点就绪时取消，迟到的节点仍会断开', async () => {
    const { tap, transport, detach, events, track, ctx } = setup()
    let ready!: (f: () => void) => void
    tap.mockImplementation(
      () =>
        new Promise((resolve) => {
          ready = resolve
        }),
    )
    const pending = transport.start()
    await vi.waitFor(() => expect(tap).toHaveBeenCalledOnce(), { interval: 1 })
    transport.stop()
    ready(detach)
    await pending
    expect(detach).toHaveBeenCalledOnce()
    expect(track.stop).toHaveBeenCalledOnce()
    expect(ctx.close).toHaveBeenCalledOnce()
    for (const event of Object.values(events)) expect(event).not.toHaveBeenCalled()
  })
})

describe('演唱采集生命周期', () => {
  it('录制中重复取消只清理一次，迟到的输入、时钟和断开事件都不评分', async () => {
    const { transport, ctx, tick, cancel, track, detach, events, feed } = setup()
    await transport.start()
    expect(events.move).toHaveBeenCalledWith('prepare', 0, 2)
    tick(1.1)
    feed(1.1)
    expect(events.frame).toHaveBeenCalledOnce()
    const ended = track.onended!
    transport.stop()
    transport.stop()
    feed(1.2)
    tick(3)
    ended()
    expect(cancel).toHaveBeenCalledExactlyOnceWith(1)
    expect(track.stop).toHaveBeenCalledOnce()
    expect(track.onended).toBeNull()
    expect(track.onmute).toBeNull()
    expect(detach).toHaveBeenCalledOnce()
    expect(ctx.close).toHaveBeenCalledOnce()
    expect(events.frame).toHaveBeenCalledOnce()
    expect(events.finish).not.toHaveBeenCalled()
    expect(events.failure).not.toHaveBeenCalled()
  })
  it.each([
    ['断开', /断开/],
    ['静音', /静音/],
    ['时间跳变', /时间不连续/],
    ['丢帧', /时间不连续/],
    ['漏录开头', /时间不连续/],
    ['暂停', /计时中断/],
    ['输入超时', /计时中断/],
  ] as const)('采集中出现%s 时只提示一次，不提交残缺结果', async (reason, message) => {
    const { transport, ctx, tick, track, detach, events, feed, tap } = setup()
    await transport.start()
    tick(1)
    if (reason === '断开') track.onended!()
    if (reason === '静音') track.onmute!()
    if (reason === '丢帧') tap.mock.calls[0][3]!()
    if (reason === '漏录开头') feed(1.165)
    if (reason === '时间跳变') {
      feed(1.1)
      feed(1.5)
    }
    if (reason === '暂停') {
      feed(1.1)
      ctx.state = 'suspended'
    }
    tick(1.8)
    tick(3)
    expect(events.failure).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(message))
    expect(events.finish).not.toHaveBeenCalled()
    expect(track.stop).toHaveBeenCalledOnce()
    expect(detach).toHaveBeenCalledOnce()
    expect(ctx.close).toHaveBeenCalledOnce()
  })
  it.each([true, false])('等待晚到的连续尾包，按录音开关返回完整音频 (%s)', async (record) => {
    const { transport, tick, events, feed, track, detach, tap } = setup(record)
    await transport.start()
    expect(tap.mock.calls[0][4]!(0.3, 1)).toBe(true)
    expect(tap.mock.calls[0][4]!(1, 1.1)).toBe(false)
    feed(0.3)
    tick(1.1)
    feed(1.085, new Float32Array(43200))
    tick(2.4)
    expect(events.finish).not.toHaveBeenCalled()
    expect(track.stop).not.toHaveBeenCalled()
    feed(1.985, new Float32Array(4800).fill(0.5))
    tick(2.5)
    tick(3)
    expect(events.failure).not.toHaveBeenCalled()
    expect(events.finish).toHaveBeenCalledOnce()
    const clip = events.finish.mock.calls[0][0]
    if (record) {
      expect(clip).toBeInstanceOf(Int16Array)
      expect(clip).toHaveLength(rate)
      expect(clip.at(-1)).toBe(16384)
    } else expect(clip).toBeUndefined()
    expect(track.stop).toHaveBeenCalledOnce()
    expect(detach).toHaveBeenCalledOnce()
  })
  it('末尾没有采样时不补静音交给评分', async () => {
    const { transport, tick, feed, events, track } = setup()
    await transport.start()
    tick(1.1)
    feed(1.085, new Float32Array(24000))
    tick(2.25)
    tick(3)
    expect(events.failure).toHaveBeenCalledOnce()
    expect(events.finish).not.toHaveBeenCalled()
    expect(track.stop).toHaveBeenCalledOnce()
  })
})

describe('演唱检测器接线', () => {
  const input = Float32Array.from(
    { length: 2048 },
    (_, i) => 0.1 * Math.sin((2 * Math.PI * 440 * i) / 48000),
  )
  it.each(['preview', 'replay'] as const)('%s 不打开输入或调用本机模型', async (action) => {
    const { transport, getUserMedia, detector } = setup(false, true, action)
    await transport.start()
    transport.stop()
    expect(getUserMedia).not.toHaveBeenCalled()
    expect(detector).not.toHaveBeenCalled()
    expect(invoke).not.toHaveBeenCalled()
  })
  it('未开启 Tiny 时只使用原 Pitchy 音高检测', async () => {
    const { transport, feed, events, detector } = setup(false)
    await transport.start()
    feed(1.1, input)
    transport.stop()
    expect(detector).toHaveBeenCalledExactlyOnceWith('pitchy')
    expect(invoke).not.toHaveBeenCalled()
    expect(events.frame).toHaveBeenCalledTimes(2)
    expect(events.frame.mock.calls[1][0].midi).toBeCloseTo(69, 1)
  })
  it('听后跟唱跳过示范和倒数，取消后迟到回包不再推送', async () => {
    const { transport, feed, events, detector } = setup(false, true, 'echo')
    invoke.mockResolvedValue([440, 0.99])
    await transport.start()
    expect(events.move).toHaveBeenCalledWith('listen', 0, 0)
    feed(2.1 - input.length / 48000, input)
    expect(invoke).not.toHaveBeenCalled()
    feed(2.1, input)
    expect(detector).toHaveBeenCalledExactlyOnceWith('tiny')
    expect(invoke).toHaveBeenCalledOnce()
    transport.stop()
    await Promise.resolve()
    expect(events.frame).not.toHaveBeenCalled()
    expect(events.finish).not.toHaveBeenCalled()
    expect(events.failure).not.toHaveBeenCalled()
  })
  it('结束时先交付最后一包的两个原始时间点，再回调评分，后续推理不能改写结果', async () => {
    const { transport, feed, events, tick } = setup(false, true, 'sing', input.length / 48000)
    invoke.mockResolvedValue([440, 0.99])
    await transport.start()
    tick(1.1)
    feed(1.085, input)
    expect(events.frame).not.toHaveBeenCalled()
    tick(2.25)
    await Promise.resolve()
    expect(events.frame).toHaveBeenCalledTimes(2)
    expect(events.frame.mock.calls[0][0].time).toBeCloseTo(0, 6)
    expect(events.frame.mock.calls[1][0].time).toBeCloseTo(1024 / 48000, 6)
    expect(events.finish).toHaveBeenCalledOnce()
    expect(events.frame.mock.invocationCallOrder[1]).toBeLessThan(
      events.finish.mock.invocationCallOrder[0],
    )
    expect(invoke).toHaveBeenCalledOnce()
  })
})
