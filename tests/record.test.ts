import { afterEach, expect, test, vi } from 'vitest'
import { capture } from '../src/capture/record'
import { Monitor } from '../src/capture/monitor'
import { analyze } from '../src/capture/process'

const rate = 48000
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
async function start(stalledWorklet = false, monitor?: Monitor) {
  vi.useFakeTimers()
  vi.stubGlobal('window', globalThis)
  const track = {
    readyState: 'live',
    muted: false,
    label: '模拟输入',
    onended: null as null | (() => void),
    stop: vi.fn(),
  }
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] }
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => stream } })
  const processor = {
    connect: vi.fn(),
    disconnect: vi.fn(),
    onaudioprocess: null as null | ((e: unknown) => void),
  }
  const context = {
    state: 'running',
    sampleRate: rate,
    currentTime: 0,
    resume: async () => {},
    close: async () => {},
    audioWorklet: stalledWorklet ? { addModule: async () => {} } : undefined,
    createMediaStreamSource: () => ({ connect: () => processor, disconnect: vi.fn() }),
    createScriptProcessor: () => processor,
  }
  vi.stubGlobal(
    'AudioContext',
    class {
      constructor() {
        return context
      }
    },
  )
  if (stalledWorklet)
    vi.stubGlobal(
      'AudioWorkletNode',
      class {
        port = { close: vi.fn() }
        disconnect = vi.fn()
      },
    )
  const ctrl = new AbortController()
  const result = capture(ctrl.signal, () => {}, '', undefined, monitor)
  void result.catch(() => {})
  await vi.advanceTimersByTimeAsync(0)
  if (stalledWorklet) {
    expect(processor.onaudioprocess).toBeNull()
    await vi.advanceTimersByTimeAsync(1250)
  }
  expect(processor.onaudioprocess).toBeTypeOf('function')
  let frame = 0
  function feed(count: number, interval = 43, skip = 0) {
    frame += skip
    for (let i = 0; i < count; i++) {
      vi.advanceTimersByTime(interval)
      const data = Float32Array.from({ length: 2048 }, (_, j) =>
        frame + j < rate ? 0 : 0.12 * Math.sin((2 * Math.PI * 440 * (frame + j)) / rate),
      )
      context.currentTime = (frame + data.length) / rate
      processor.onaudioprocess?.({
        playbackTime: context.currentTime + data.length / rate,
        inputBuffer: { getChannelData: () => data },
      })
      frame += 2048
    }
  }
  return { feed, track, ctrl, result, context }
}
test('delayed callback near the end does not invalidate contiguous audio', async () => {
  const { feed, result, track } = await start()
  feed(76)
  feed(1, 780)
  feed(17)
  const raw = await result
  expect(raw.data.length).toBe(4 * rate)
  expect(analyze(raw.data, rate, 440).take).toBeDefined()
  expect(track.stop).toHaveBeenCalledOnce()
})
test('slow callbacks still deliver four seconds of actual samples', async () => {
  const { feed, result } = await start()
  feed(94, 72)
  expect((await result).data.length).toBe(4 * rate)
})
test.each([true, false])(
  'after the cue a short gap must not turn the ongoing note into room noise (calibration=%s)',
  async (calibration) => {
    const monitor = new Monitor(440, 0, calibration, () => {})
    const { feed, result, track } = await start(false, monitor)
    feed(26)
    feed(1, 350, 16640)
    feed(144)
    await expect(result).rejects.toThrow(/音频帧不连续/)
    expect(track.stop).toHaveBeenCalledOnce()
  },
)
test('a gap during preparation restarts only the lead-in and delayed contiguous samples still pass', async () => {
  const { feed, result } = await start(false, new Monitor(440, 0, false, () => {}))
  feed(3)
  feed(23, 43, 2048)
  feed(1, 350)
  feed(70)
  const raw = await result
  expect(raw.endReason).toBe('')
  expect(analyze(raw.data, rate, 440).take?.hz).toBeCloseTo(440, 0)
})
test.each(['ended', 'muted', 'stalled', 'gap', 'suspended'])(
  'a late %s leaves exactly the usable prefix',
  async (reason) => {
    const { feed, result, track, context } = await start()
    feed(71)
    if (reason === 'ended') track.onended?.()
    if (reason === 'muted') {
      track.muted = true
      feed(1)
    }
    if (reason === 'suspended') {
      context.state = 'suspended'
      feed(1)
    }
    if (reason === 'gap') feed(1, 42, 4096)
    vi.advanceTimersByTime(9000)
    const raw = await result
    expect(raw.data.length).toBe(71 * 2048)
    expect(analyze(raw.data, rate, 440).take).toBeDefined()
    expect(analyze(raw.data, rate, 523).take).toBeUndefined()
    expect(track.stop).toHaveBeenCalledOnce()
  },
)
test('a short take never passes, cancellation discards even a good prefix', async () => {
  const first = await start()
  first.feed(15)
  first.track.onended?.()
  await expect(first.result).rejects.toThrow(/设备已断开/)
  const second = await start()
  second.feed(80)
  second.ctrl.abort()
  await expect(second.result).rejects.toMatchObject({ name: 'AbortError' })
  expect(second.track.stop).toHaveBeenCalled()
})
test('startup mute and mid-take mute do not count as audio', async () => {
  const { feed, track, result } = await start()
  track.muted = true
  feed(20)
  track.muted = false
  feed(27)
  track.muted = true
  feed(5)
  track.muted = false
  feed(94)
  const raw = await result
  expect(raw.data.length).toBe(rate * 4)
  expect(raw.endReason).toBe('')
})
test('no audio and a stuck context give actionable failures and release the input', async () => {
  const empty = await start()
  vi.advanceTimersByTime(5100)
  await expect(empty.result).rejects.toThrow(/未收到麦克风数据/)
  expect(empty.track.stop).toHaveBeenCalledOnce()
  const paused = await start()
  paused.context.state = 'suspended'
  paused.feed(1)
  vi.advanceTimersByTime(5100)
  await expect(paused.result).rejects.toThrow(/系统暂停/)
  expect(paused.track.stop).toHaveBeenCalledOnce()
})

test('a module that loads but never delivers samples falls back on the same input', async () => {
  const { feed, result, track } = await start(true)
  feed(94)
  const raw = await result
  expect(raw.data.length).toBe(rate * 4)
  expect(analyze(raw.data, rate, 440).take).toBeDefined()
  expect(track.stop).toHaveBeenCalledOnce()
})

test('repeated or reversed frame positions are never spliced into a sustained note', async () => {
  const { feed, result } = await start()
  feed(73)
  feed(1, 42, -2048)
  const raw = await result
  expect(raw.endReason).toContain('不连续')
  expect(raw.data.length).toBe(73 * 2048)
})
