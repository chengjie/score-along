import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VocalLive, type VocalLiveEvents } from '../src/learning/vocalLive'

const { invoke, isTauri, estimate } = vi.hoisted(() => ({
  invoke: vi.fn<(command: string, args: { samples: number[]; rate: number }) => Promise<number[]>>(),
  isTauri: vi.fn<() => boolean>(),
  estimate: vi.fn<() => [number, number]>(),
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri }))
vi.mock('pitchy', () => ({ PitchDetector: { forFloat32Array: () => ({ findPitch: estimate }) } }))
beforeEach(() => {
  vi.useFakeTimers()
  invoke.mockReset().mockResolvedValue([440, 0.95])
  estimate.mockReset().mockReturnValue([440, 0.96])
  isTauri.mockReset().mockReturnValue(true)
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

function setup(neural = true, rate = 48000, a4 = 440) {
  const frame = vi.fn<VocalLiveEvents['frame']>()
  const detector = vi.fn()
  const live = new VocalLive(rate, a4, neural, { frame, detector })
  const samples = new Float32Array(live.size)
  const push = (time: number, level = 0.25) => live.push(samples.fill(level), time)
  const points = () => frame.mock.calls.map(([p]) => p)
  return { live, push, points, detector, frame, samples }
}
function holdRequest() {
  let complete!: (values: number[]) => void
  invoke.mockReturnValueOnce(
    new Promise<number[]>((resolve) => {
      complete = resolve
    }),
  )
  return complete
}

describe('本机演唱检测', () => {
  it.each([
    [false, true, 48000],
    [true, false, 48000],
    [true, true, 8000],
    [true, true, 384000],
  ] as const)('neural=%s、Tauri=%s、采样率 %i 时仅用 Pitchy', (neural, desktop, rate) => {
    isTauri.mockReturnValue(desktop)
    const { push, points, detector } = setup(neural, rate)
    push(1)
    expect(invoke).not.toHaveBeenCalled()
    expect(points()).toEqual([{ time: 1, midi: 69 }])
    expect(detector).toHaveBeenCalledExactlyOnceWith('pitchy')
  })
  it('低电平或非有限输入直接保留静音帧，不触发任一检测器', () => {
    const { push, points, frame } = setup()
    push(0, 0)
    push(0.02, 0.002)
    push(0.04, NaN)
    push(0.06, Infinity)
    push(0.08, -17)
    expect(estimate).not.toHaveBeenCalled()
    expect(invoke).not.toHaveBeenCalled()
    expect(points().map((p) => p.midi)).toEqual([null, null, null, null, null])
    expect(frame.mock.calls.map(([, db]) => db)).toEqual([-100, -54, -100, -100, -100])
  })
  it('忽略非有限、倒序与重复时间点，不重排已交付的采集时间', () => {
    const { push, points } = setup(false)
    for (const time of [-1, NaN, 0, 0.02, 0.01, 0.02, 0.04]) push(time)
    expect(points().map((p) => p.time)).toEqual([0, 0.02, 0.04])
  })
  it('只使用当前输入窗和本机采样率，按实际 A4 和两者的对数音高中点换算', async () => {
    const { push, samples, detector, points } = setup(true, 96000, 442)
    invoke.mockResolvedValueOnce([444, 0.98])
    push(7.25)
    samples.fill(0)
    expect(invoke).toHaveBeenCalledExactlyOnceWith('vocal_live', {
      samples: Array(4096).fill(0.25),
      rate: 96000,
    })
    expect(detector).toHaveBeenCalledExactlyOnceWith('tiny')
    await vi.advanceTimersByTimeAsync(0)
    expect(points()[0].time).toBe(7.25)
    expect(points()[0].midi).toBeCloseTo(69 + 12 * Math.log2(Math.sqrt(440 * 444) / 442), 8)
  })
  it.each([
    [440, 0.95, 880, 0.99, 69],
    [440, 0.95, 442, 0.3, 69],
    [440, 0.95, 0, 0, 69],
    [440, 0.5, 220, 0.95, 57],
    [440, 0.5, 220, 0.7, null],
    [440, 0.5, 1800, 0.99, null],
  ] as const)('Pitchy %i / %f 和 Tiny %i / %f 交叉校验', async (p, c, hz, confidence, midi) => {
    const { push, points } = setup()
    estimate.mockReturnValueOnce([p, c])
    invoke.mockResolvedValueOnce([hz, confidence])
    push(1)
    await vi.advanceTimersByTimeAsync(0)
    expect(points()).toEqual([{ time: 1, midi }])
  })
})

describe('实时检测时序与降级', () => {
  it('仅一笔推理在途，保留最新窗快照，所有中间帧和静音按采集时间交付', async () => {
    const { push, points, samples } = setup()
    const first = holdRequest(),
      second = holdRequest()
    estimate.mockReturnValue([0, 0])
    push(3)
    push(3.02, 0)
    estimate.mockReturnValueOnce([220, 0.95])
    push(3.04)
    push(3.06, 0.5)
    samples.fill(0)
    expect(invoke).toHaveBeenCalledOnce()
    expect(points()).toEqual([])
    first([440, 0.96])
    await vi.advanceTimersByTimeAsync(0)
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(invoke.mock.calls[1][1].samples).toEqual(Array(2048).fill(0.5))
    expect(points()).toEqual([
      { time: 3, midi: 69 },
      { time: 3.02, midi: null },
      { time: 3.04, midi: 57 },
    ])
    second([880, 0.97])
    await vi.advanceTimersByTimeAsync(0)
    expect(points()[3]).toEqual({ time: 3.06, midi: 81 })
    expect(vi.getTimerCount()).toBe(0)
  })
  it('冷启动慢时先按 Pitchy 交付，迟到结果不会覆盖其后的音或丢失帧', async () => {
    const { push, points, detector } = setup()
    const ready = holdRequest()
    push(0)
    await vi.advanceTimersByTimeAsync(80)
    expect(points()).toEqual([{ time: 0, midi: 69 }])
    for (let i = 1; i < 20; i++) push(i * 0.02)
    expect(points()).toHaveLength(20)
    expect(invoke).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(420)
    ready([442, 0.96])
    await vi.advanceTimersByTimeAsync(0)
    expect(points()).toHaveLength(20)
    estimate.mockReturnValue([0, 0])
    push(0.5)
    await vi.advanceTimersByTimeAsync(0)
    expect(points().at(-1)).toEqual({ time: 0.5, midi: 69 })
    expect(detector).toHaveBeenCalledExactlyOnceWith('tiny')
    expect(invoke).toHaveBeenCalledTimes(2)
  })
  it('音频块密集到达也会限流，积压不超过一小段采集时间', () => {
    const { push, points, live } = setup()
    holdRequest()
    for (let i = 0; i < 50; i++) push(i * 0.01)
    expect(points()).toHaveLength(50)
    expect(invoke).toHaveBeenCalledOnce()
    live.stop()
    expect(vi.getTimerCount()).toBe(0)
  })
  it.each([true, false])('冷启动=%s 时请求超时，本轮停止提交，忽略迟到回包', async (cold) => {
    const { push, points, detector } = setup()
    if (!cold) {
      push(0)
      await vi.advanceTimersByTimeAsync(0)
    }
    const complete = holdRequest()
    push(1)
    push(1.02, 0)
    await vi.advanceTimersByTimeAsync(cold ? 1100 : 100)
    expect(detector.mock.calls).toEqual([['tiny'], ['pitchy']])
    expect(points().slice(-2)).toEqual([
      { time: 1, midi: 69 },
      { time: 1.02, midi: null },
    ])
    push(3)
    complete([443, 0.95])
    await vi.advanceTimersByTimeAsync(0)
    expect(points()).toHaveLength(cold ? 3 : 4)
    expect(invoke).toHaveBeenCalledTimes(cold ? 1 : 2)
    expect(vi.getTimerCount()).toBe(0)
  })
  it.each([
    { response: undefined },
    { response: [440, NaN] },
    { response: [440] },
    { response: [440, 2] },
  ])('本机命令拒绝或返回无效数据 $response 仅降级一次', async ({ response }) => {
    const { push, points, detector } = setup()
    if (response) invoke.mockResolvedValueOnce(response)
    else invoke.mockRejectedValueOnce(Error('unavailable'))
    push(1)
    push(1.02)
    await vi.advanceTimersByTimeAsync(0)
    push(1.04)
    expect(points().map((p) => p.midi)).toEqual([69, 69, 69])
    expect(invoke).toHaveBeenCalledOnce()
    expect(detector.mock.calls).toEqual([['tiny'], ['pitchy']])
    expect(vi.getTimerCount()).toBe(0)
  })
  it('主动取消丢弃未交付结果，正常结束按原时间补齐，任何迟到回包都不再回调', async () => {
    for (const finish of [false, true]) {
      const { live, push, points, detector } = setup()
      const complete = holdRequest()
      push(1)
      push(1.02, 0)
      if (finish) live.flush()
      live.stop()
      push(1.04)
      complete([442, 0.95])
      await vi.advanceTimersByTimeAsync(1500)
      expect(points()).toEqual(
        finish
          ? [
              { time: 1, midi: 69 },
              { time: 1.02, midi: null },
            ]
          : [],
      )
      expect(detector).toHaveBeenCalledOnce()
      expect(vi.getTimerCount()).toBe(0)
    }
  })
})
