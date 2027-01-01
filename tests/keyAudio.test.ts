import { afterEach, expect, test, vi } from 'vitest'
import { effectScope } from 'vue'
import { PitchDetector } from 'pitchy'
import { useAudio } from '../src/audio'
import { pitchError, reference } from '../src/music'
import { loadSample } from '../src/samples'
import { slot } from '../src/capture/bank'
import { personal } from '../src/capture/library'
import { level, playbackInfo, toneChoice } from '../src/tonePreference'

// Exercise the real request ownership and fade logic without speakers or a mic.
vi.mock('vue', async () => ({
  ...(await vi.importActual<typeof import('vue')>('vue')),
  onBeforeUnmount: vi.fn(),
}))
// Load real tone preferences so the translated playback labels are tested too.
const storage = vi.hoisted(() => {
  const mock = { getItem: () => null, setItem: vi.fn() }
  vi.stubGlobal('localStorage', mock)
  return mock
})
vi.mock('../src/capture/library', () => ({ personal: vi.fn() }))
vi.mock('../src/samples', async () => ({
  ...(await vi.importActual<typeof import('../src/samples')>('../src/samples')),
  loadSample: vi.fn(),
}))

const buffer = { duration: 2 } as AudioBuffer
const link = (node: unknown) => node
function param() {
  return {
    value: 1,
    setValueAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
  }
}
function source(ctx: unknown) {
  return {
    context: ctx,
    playbackRate: { value: 1 },
    start: vi.fn(),
    stop: vi.fn(),
    loop: false,
    connect: link,
    disconnect: vi.fn(),
    onended: () => {},
  }
}
let scope: ReturnType<typeof effectScope>
function setup() {
  const sources: ReturnType<typeof source>[] = []
  const gains: ReturnType<typeof param>[] = []
  const copyToChannel = vi.fn<(data: Float32Array, channel: number) => void>()
  const ctx = {
    currentTime: 0,
    state: 'running',
    sampleRate: 44100,
    createGain() {
      const gain = param()
      gains.push(gain)
      return { context: ctx, gain, connect: link, disconnect: vi.fn() }
    },
    createBufferSource() {
      const voice = source(ctx)
      sources.push(voice)
      return voice
    },
    createBuffer: () => ({ duration: 2, copyToChannel }),
  }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('navigator', {})
  vi.stubGlobal(
    'AudioContext',
    class {
      constructor() {
        return ctx
      }
    },
  )
  vi.mocked(loadSample).mockResolvedValue(buffer)
  vi.mocked(personal).mockResolvedValue(undefined)
  level.value = 'normal'
  toneChoice.value = 'auto'
  scope = effectScope()
  const audio = scope.run(() => useAudio(vi.fn(), vi.fn()))!
  return { ...audio, sources, gains, ctx, copyToChannel }
}
afterEach(() => {
  scope.stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

test('piano keys and previews sound A0 at its actual pitch, then use the C8 sample', async () => {
  const a = setup()
  const detector = PitchDetector.forFloat32Array(8192)
  await a.keyOn('low', reference(21, 440), 'piano')
  await a.listen(reference(21, 432), 'piano')
  expect(loadSample).not.toHaveBeenCalled()
  expect(playbackInfo.value).not.toContain('音域外')
  expect(a.copyToChannel).toHaveBeenCalledTimes(2)
  for (const [i, expected] of [27.5, 27].entries()) {
    const pcm = a.copyToChannel.mock.calls[i][0]
    const [hz, clarity] = detector.findPitch(pcm.subarray(4000, 4000 + 8192), a.ctx.sampleRate)
    expect(clarity).toBeGreaterThan(0.9)
    expect(Math.abs(pitchError(hz, expected))).toBeLessThan(5)
  }
  await a.keyOn('high', reference(108, 440), 'piano')
  expect(loadSample).toHaveBeenCalledWith(a.ctx, 'piano-108-normal.flac')
  expect(a.sources).toHaveLength(3)
  for (const voice of a.sources) expect(voice.start).toHaveBeenCalledOnce()
})

test('releasing a key keeps the other notes live until the final source ends', async () => {
  const a = setup()
  await Promise.all([a.keyOn('a', 440, 'piano'), a.keyOn('b', 550, 'piano')])
  const [one, two] = a.sources
  expect(a.playing.value).toBe(true)
  a.ctx.currentTime = 1
  a.keyOff('a')
  a.keyOff('a')
  expect(one.stop).toHaveBeenCalledTimes(1)
  expect(one.stop.mock.calls[0][0]).toBeCloseTo(1.101)
  expect(two.stop).not.toHaveBeenCalled()
  one.onended()
  expect(a.playing.value).toBe(true)
  two.onended()
  expect(a.playing.value).toBe(false)
})
test('replacing the same slot survives the old ended event and does not interrupt other strings', async () => {
  const a = setup()
  await a.keyOn('string-1', 330, 'guitar')
  await a.keyOn('string-2', 247, 'guitar')
  await a.keyOn('string-1', 350, 'guitar')
  const [old, other, current] = a.sources
  expect(old.stop).toHaveBeenCalledTimes(1)
  old.onended()
  expect(other.stop).not.toHaveBeenCalled()
  a.keyOff('string-1')
  expect(current.stop).toHaveBeenCalledTimes(1)
})
test('a short key tap has an attack but a late decoder cannot replay an obsolete gesture', async () => {
  vi.useFakeTimers()
  const a = setup()
  const started = a.keyOn('a', 440, 'piano')
  a.keyOff('a')
  await started
  expect(a.sources[0].stop.mock.calls[0][0]).toBeCloseTo(0.161)
  const delayed = a.keyOn('b', 440, 'piano')
  a.keyOff('b')
  vi.advanceTimersByTime(350)
  await delayed
  expect(a.sources).toHaveLength(1)
})
test('blur, silence, key reset and a tone change invalidate pending decodes', async () => {
  const a = setup()
  for (const reset of [
    () => window.dispatchEvent(new Event('blur')),
    a.silence,
    a.releaseKeys,
    () => {
      toneChoice.value = 'nylon'
    },
  ]) {
    let resolve!: (value: AudioBuffer) => void
    vi.mocked(loadSample).mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r
        }),
    )
    const pending = a.keyOn('test', 440, 'piano')
    await Promise.resolve()
    reset()
    resolve(buffer)
    await pending
  }
  expect(a.sources).toHaveLength(0)
  expect(a.playing.value).toBe(false)
})
test('previews and keyboard gestures preempt each other but key reset leaves previews alone', async () => {
  const a = setup()
  await a.keyOn('a', 440, 'piano')
  await a.listen(440)
  expect(a.sources[0].stop).toHaveBeenCalled()
  const preview = a.sources[1]
  expect(preview.stop).toHaveBeenCalledTimes(1)
  a.releaseKeys()
  expect(preview.stop).toHaveBeenCalledTimes(1)
  await a.keyOn('b', 440, 'piano')
  expect(preview.stop).toHaveBeenCalledTimes(2)
  a.silence()
  expect(a.playing.value).toBe(false)
})
test('a held custom reed uses the exact requested fingering, tuning and dynamics', async () => {
  const a = setup()
  level.value = 'accent'
  const reed = { hole: 3, draw: true, slide: false }
  vi.mocked(personal).mockResolvedValue({
    key: slot(reed, 'accent'),
    rate: 44100,
    hz: 440,
    loop: 22050,
    pcm: new Int16Array(44100),
  })
  await a.keyOn('harp', 442, 'harmonica', reed)
  expect(personal).toHaveBeenCalledWith(442, 'accent', reed)
  expect(a.sources[0].playbackRate.value).toBeCloseTo(442 / 440)
  expect(a.sources[0].loop).toBe(true)
  expect(a.sources[0].stop).toHaveBeenCalledWith(15)
  expect(playbackInfo.value).toBe('自录口琴')
  expect(a.gains[0].value).toBe(1.22)
})
test('polyphony has bounded gain and retires a released note before stealing a held note', async () => {
  const a = setup()
  for (let i = 0; i < 8; i++) await a.keyOn(String(i), 440, 'piano')
  const bus = a.gains[1]
  expect(bus.linearRampToValueAtTime.mock.calls.at(-1)?.[0] * 8 * 0.46 * 1.22).toBeLessThan(1)
  a.keyOff('4')
  await a.keyOn('8', 440, 'piano')
  expect(a.sources[4].stop).toHaveBeenCalledTimes(2)
  expect(a.sources[0].stop).not.toHaveBeenCalled()
  await a.keyOn('9', 440, 'piano')
  expect(a.sources[0].stop).toHaveBeenCalledTimes(1)
})
