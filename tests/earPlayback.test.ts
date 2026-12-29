import { afterEach, expect, test, vi } from 'vitest'
import { createEarPlayback } from '../src/learning/earPlayback'
import { loadSample, matchSample } from '../src/samples'

vi.mock('../src/tonePreference', () => ({ level: { value: 'normal' } }))
vi.mock('../src/samples', async (original) => ({
  ...(await original<typeof import('../src/samples')>()),
  loadSample: vi.fn(),
}))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

// Exercise the actual sample scheduler without opening audio devices.
function setup() {
  const doc = Object.assign(new EventTarget(), { hidden: false })
  vi.stubGlobal('document', doc)
  const connect = (to: unknown) => to
  const disconnect = vi.fn()
  const buffer = { duration: 2 } as AudioBuffer
  vi.mocked(loadSample).mockResolvedValue(buffer)
  const source = () => ({
    connect,
    buffer: null as AudioBuffer | null,
    playbackRate: { value: 0 },
    frequency: { value: 0 },
    start: vi.fn(),
    stop: vi.fn(),
  })
  const notes = vi.fn(source)
  const oscillator = vi.fn(source)
  const clock = {
    state: 'running',
    currentTime: 0,
    destination: {},
    resume: vi.fn(async () => {
      clock.state = 'running'
    }),
    close: vi.fn(async () => {
      clock.state = 'closed'
    }),
    createGain: () => ({
      gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() },
      connect,
      disconnect,
    }),
    createBufferSource: notes,
    createOscillator: oscillator,
  }
  vi.stubGlobal(
    'AudioContext',
    class {
      constructor() {
        return clock
      }
    },
  )
  let frame: FrameRequestCallback | undefined
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frame = cb
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', () => {
    frame = undefined
  })
  return {
    player: createEarPlayback(),
    doc,
    clock,
    notes,
    oscillator,
    disconnect,
    ready: () => vi.waitFor(() => expect(frame).toBeDefined()),
    tick(t: number) {
      clock.currentTime = t
      frame?.(t * 1000)
    },
  }
}

test('两组对比共用采样与时钟，标准音随偏好，组标签在起音时切换', async () => {
  const { player, clock, tick, ready, notes, disconnect } = setup()
  clock.state = 'suspended'
  const group = vi.fn()
  const playing = player.play(
    [
      [69, 72],
      [69, 73],
    ],
    'piano',
    442,
    group,
  )
  expect(clock.resume).toHaveBeenCalledOnce()
  await ready()
  expect(loadSample).toHaveBeenCalledTimes(3)
  const sources = notes.mock.results.map((r) => r.value)
  expect(sources.map((n) => Math.round(n.start.mock.calls[0][0] * 1000))).toEqual([40, 720, 1730, 2410])
  expect(sources[0].playbackRate.value).toBeCloseTo(matchSample('piano', 442, 'normal')!.rate)
  expect(group).not.toHaveBeenCalled()
  tick(0.05)
  tick(1.72)
  expect(group.mock.calls).toEqual([[0]])
  tick(1.74)
  expect(group.mock.calls).toEqual([[0], [1]])
  tick(3)
  await expect(playing).resolves.toBe(true)
  expect(disconnect).toHaveBeenCalledOnce()
  player.dispose()
  expect(clock.close).toHaveBeenCalledOnce()
})

test('慢速重听加长间隔，不改变音高，无匹配采样仍按实际频率播放', async () => {
  const { player, ready, tick, oscillator } = setup()
  const playing = player.play([[33, 34]], 'harmonica', 432, undefined, true)
  await ready()
  const first = oscillator.mock.results[0].value
  expect(first.frequency.value).toBe(54)
  expect(oscillator.mock.results[1].value.start).toHaveBeenCalledWith(1.04)
  tick(2)
  await expect(playing).resolves.toBe(true)
  player.dispose()
})

test('连点立刻取消未完成解码，旧请求失败不影响新题，页面隐藏立即断音', async () => {
  const { player, doc, notes, ready, disconnect } = setup()
  let fail!: (error: Error) => void
  vi.mocked(loadSample).mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = reject
      }),
  )
  const first = player.play([[60]], 'piano', 440)
  const second = player.play([[60]], 'harmonica', 440)
  await expect(first).resolves.toBe(false)
  fail(Error('late'))
  await ready()
  expect(notes).toHaveBeenCalledOnce()
  expect(loadSample).toHaveBeenLastCalledWith(expect.anything(), expect.stringContaining('harmonica'))
  doc.hidden = true
  doc.dispatchEvent(new Event('visibilitychange'))
  await expect(second).resolves.toBe(false)
  expect(disconnect).toHaveBeenCalledTimes(2)
  player.dispose()
  player.dispose()
  doc.hidden = false
  await expect(player.play([[60]], 'piano', 440)).resolves.toBe(false)
})

test('解码失败、设备中断不算听完，停在组回调里也不会播放后面的组', async () => {
  const { player, ready, tick, clock, disconnect } = setup()
  vi.mocked(loadSample).mockRejectedValueOnce(Error('decode'))
  await expect(player.play([[60]], 'piano', 440)).rejects.toThrow('decode')
  const interrupted = player.play([[60]], 'piano', 440)
  await ready()
  clock.state = 'suspended'
  tick(0.1)
  await expect(interrupted).rejects.toThrow('播放中断')
  const group = vi.fn(player.stop)
  const cancelled = player.play([[60], [72]], 'piano', 440, group)
  await ready()
  tick(3)
  await expect(cancelled).resolves.toBe(false)
  expect(group).toHaveBeenCalledOnce()
  expect(disconnect).toHaveBeenCalledTimes(3)
  player.dispose()
})

test('音频解锁超时可重试，离开时不等待系统解锁', async () => {
  vi.useFakeTimers()
  const { player, clock } = setup()
  clock.state = 'suspended'
  clock.resume.mockImplementation(() => new Promise<void>(() => {}))
  const pending = player.play([[60]], 'piano', 440)
  const timedOut = expect(pending).rejects.toThrow('超时')
  await vi.advanceTimersByTimeAsync(5100)
  await timedOut
  const retry = player.play([[60]], 'piano', 440)
  player.dispose()
  await expect(retry).resolves.toBe(false)
  expect(clock.close).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})
