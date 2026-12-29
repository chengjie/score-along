import { afterEach, expect, test, vi } from 'vitest'
import { effectScope } from 'vue'
import { selectedInput, useAudio } from '../src/audio'
import type { Signal } from '../src/detector'

// Use the real microphone lifecycle and live display, with a fake clock,
// capture device and detector. No device, browser storage or speaker access.
const unmount = vi.hoisted(() => vi.fn<(fn: () => void) => void>())
const detect = vi.hoisted(() => vi.fn())
vi.mock('vue', async () => ({
  ...(await vi.importActual<typeof import('vue')>('vue')),
  onBeforeUnmount: unmount,
}))
vi.mock('../src/detector', () => ({ createDetector: () => detect }))
vi.mock('../src/capture/library', () => ({ personal: vi.fn() }))
vi.mock('../src/tonePreference', async () => {
  const { ref } = await import('vue')
  return { level: ref('normal'), playbackSource: ref(''), toneChoice: ref('auto') }
})

let scope: ReturnType<typeof effectScope>
function setup() {
  let now = 0
  const raf = new Map<number, FrameRequestCallback>()
  let ticket = 0
  vi.stubGlobal('performance', { now: () => now })
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
    raf.set(++ticket, fn)
    return ticket
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => raf.delete(id))
  const track = {
    label: '模拟输入',
    stop: vi.fn(),
    onended: null as (() => void) | null,
    readyState: 'live',
  }
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] }
  const getUserMedia = vi.fn(async () => stream)
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'running'
      sampleRate = 44100
      createAnalyser() {
        return { fftSize: 0, getFloatTimeDomainData: vi.fn() }
      }
      createMediaStreamSource() {
        return { connect: vi.fn(), disconnect: vi.fn() }
      }
      async close() {}
    },
  )
  scope = effectScope()
  const audio = scope.run(() => useAudio())!
  function tick(ms: number, signal: Signal = 'voiced') {
    now = ms
    detect.mockReturnValue({
      signal,
      hz: signal === 'voiced' ? 440 : null,
      db: signal === 'quiet' ? -90 : -18,
    })
    for (const [id, fn] of [...raf.entries()]) {
      raf.delete(id)
      fn(ms)
    }
  }
  return { audio, track, stream, getUserMedia, tick, raf }
}
afterEach(() => {
  unmount.mock.calls[0]?.[0]()
  scope.stop()
  selectedInput.value = ''
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

test('虚拟乐器只显示当前音高，静音会清空读数且不写入本地成绩', async () => {
  const p = setup()
  expect(p.getUserMedia).not.toHaveBeenCalled()
  await p.audio.start()
  for (let ms = 0; ms <= 7000; ms += 100) p.tick(ms)
  expect(p.audio.activeDevice.value).toBe('模拟输入')
  expect(p.audio.reading.value?.db).toBe(-18)
  expect(p.audio.reading.value?.hz).toBe(440)
  for (const signal of ['quiet', 'unclear'] as const) {
    p.tick(signal === 'quiet' ? 7100 : 7200, signal)
    expect(p.audio.reading.value?.signal).toBe(signal)
    expect(p.audio.reading.value?.hz).toBeNull()
  }
  p.audio.stop()
  expect(p.raf.size).toBe(0)
  expect(p.track.stop).toHaveBeenCalledOnce()
  expect(localStorage.setItem).not.toHaveBeenCalled()
})

test('等待授权时取消，迟到的设备流立即释放', async () => {
  const p = setup()
  let resolve!: (stream: typeof p.stream) => void
  p.getUserMedia.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done
      }),
  )
  const started = p.audio.start()
  await Promise.resolve()
  expect(p.audio.pending.value).toBe(true)
  p.audio.stop()
  resolve(p.stream)
  await started
  expect(p.track.stop).toHaveBeenCalledOnce()
  expect(p.audio.pending.value).toBe(false)
  expect(p.raf.size).toBe(0)
})

test.each(['提前结束', '页面隐藏', '关闭页面', '设备断开', '切换设备', '离开页面'] as const)(
  '%s 后关闭麦克风，不留下计时任务',
  async (action) => {
    const p = setup()
    await p.audio.start()
    p.tick(500)
    if (action === '提前结束') p.audio.stop()
    else if (action === '页面隐藏') {
      Object.assign(document, { hidden: true })
      document.dispatchEvent(new Event('visibilitychange'))
    } else if (action === '关闭页面') window.dispatchEvent(new Event('pagehide'))
    else if (action === '设备断开') p.track.onended?.()
    else if (action === '离开页面') unmount.mock.calls[0][0]()
    else p.audio.switchInput('b')
    expect(p.audio.mic.value).toBe(false)
    expect(p.track.stop).toHaveBeenCalledOnce()
    expect(p.raf.size).toBe(0)
    expect(localStorage.setItem).not.toHaveBeenCalled()
  },
)

test('拒绝麦克风时提示系统授权入口', async () => {
  const p = setup()
  p.getUserMedia.mockRejectedValueOnce(new DOMException('', 'NotAllowedError'))
  await p.audio.start()
  expect(p.audio.problem.value).toContain('隐私与安全性')
  expect(p.audio.pending.value).toBe(false)
  expect(p.raf.size).toBe(0)
})

test.each([
  ['NotFoundError', '系统默认输入'],
  ['NotReadableError', '占用设备'],
])('设备异常 %s 时提供针对性操作建议', async (name, hint) => {
  const p = setup()
  p.getUserMedia.mockRejectedValueOnce(new DOMException('', name))
  await p.audio.start()
  expect(p.audio.problem.value).toContain(hint)
  expect(p.audio.mic.value).toBe(false)
  expect(localStorage.setItem).not.toHaveBeenCalled()
})

test('系统暂停时先辨别中断原因，主动释放输入流不能被误报成拔出了设备', async () => {
  const p = setup()
  p.track.stop.mockImplementation(() => {
    p.track.readyState = 'ended'
  })
  await p.audio.start()
  p.tick(2000)
  expect(p.audio.problem.value).toContain('采样间隔过长')
  expect(p.track.stop).toHaveBeenCalledOnce()
  expect(localStorage.setItem).not.toHaveBeenCalled()
})
