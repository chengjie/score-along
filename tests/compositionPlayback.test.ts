import { afterEach, expect, test, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { useCompositionPlayback } from '../src/learning/compositionPlayback'
import { layout } from '../src/learning/editor'
import type { Step } from '../src/learning/score'
import { loadSample } from '../src/samples'
import type { Tone } from '../src/tones'

vi.mock('../src/tonePreference', () => ({ level: { value: 'normal' } }))
vi.mock('../src/samples', async (original) => ({
  ...(await original<typeof import('../src/samples')>()),
  loadSample: vi.fn(),
}))

let scope: ReturnType<typeof effectScope>
afterEach(() => {
  scope.stop()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

// Drive the actual score player and demo scheduler with a simulated audio clock.
function setup(source?: Step[]) {
  const notes: number[] = []
  const ends: number[] = []
  const clicks: number[] = []
  function gainNode() {
    return {
      gain: {
        value: 1,
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        setTargetAtTime: vi.fn(),
      },
      connect: (node: unknown) => node,
      disconnect: vi.fn(),
    }
  }
  const gains: ReturnType<typeof gainNode>[] = []
  const piano = { duration: 2 } as AudioBuffer
  vi.mocked(loadSample).mockResolvedValue(piano)
  const connect = (node: unknown) => node
  const close = vi.fn(async () => {})
  let time = 0
  let frame: FrameRequestCallback | undefined
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('localStorage', { getItem: () => null })
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frame = callback
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', () => (frame = undefined))
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'running'
      get currentTime() {
        return time
      }
      resume = vi.fn()
      close = close
      sampleRate = 44100
      createBuffer = () => ({ getChannelData: () => new Float32Array(100) })
      createGain = () => {
        const node = gainNode()
        gains.push(node)
        return node
      }
      createBufferSource = () => ({
        buffer: null as AudioBuffer | null,
        playbackRate: { value: 1 },
        connect,
        start(at: number) {
          const output = this.buffer === piano ? notes : clicks
          output.push(Math.round(at * 1000))
        },
        stop(at: number) {
          ends.push(Math.round(at * 1000))
        },
      })
    },
  )
  const steps =
    source ??
    layout(
      [
        { midi: null, length: 0.5 },
        { midi: 60, length: 2 },
        { midi: null, length: 0.5 },
      ],
      2,
      0,
    )
  const bpm = ref(120)
  const audible = ref(false)
  const loop = ref(false)
  const harmony = ref(false)
  const harmonyVolume = ref(30)
  const range = ref<{ left: number; right: number }>()
  const tone = ref<Tone>('piano')
  const onError = vi.fn()
  scope = effectScope()
  const playback = scope.run(() =>
    useCompositionPlayback({
      steps: () => steps,
      bpm: () => bpm.value,
      a4: () => 440,
      audible: () => audible.value,
      loop: () => loop.value,
      harmony: () => harmony.value,
      harmonyVolume: () => harmonyVolume.value,
      range: () => range.value,
      tone: () => tone.value,
      onError,
    }),
  )!
  const tick = (ms: number) => {
    time = ms / 1000
    frame?.(ms)
  }
  const ready = () => vi.waitFor(() => expect(frame).toBeDefined())
  return {
    ...playback,
    notes,
    ends,
    gains,
    clicks,
    bpm,
    audible,
    onError,
    close,
    tick,
    ready,
    loop,
    range,
    tone,
    harmony,
    harmonyVolume,
  }
}

test('钢琴候选同步起音一次，不受节拍、循环和原谱乐器影响，结束或切换后关闭输出', async () => {
  const p = setup()
  p.tone.value = 'guitar'
  p.audible.value = p.loop.value = true
  p.previewChord([48, 52, 55, 59])
  await p.ready()
  expect(p.notes).toEqual([55, 55, 55, 55])
  expect(p.ends).toEqual([1555, 1555, 1555, 1555])
  expect(p.previewing.value).toBe(true)
  expect(p.index.value).toBe(-1)
  expect(p.playing.value).toBe(false)
  expect(p.clicks).toEqual([])
  expect(vi.mocked(loadSample).mock.calls.every(([, file]) => file.includes('piano-'))).toBe(true)
  p.tick(780)
  p.tick(1560)
  expect(p.previewing.value).toBe(false)
  expect(p.close).toHaveBeenCalledOnce()
  p.previewChord([48, 52, 55])
  p.stopChord()
  await nextTick()
  expect(p.notes).toHaveLength(4)
  expect(p.close).toHaveBeenCalledTimes(2)
  p.previewChord([48, 52, 55])
  await p.ready()
  p.toggle()
  expect(p.previewing.value).toBe(false)
  expect(p.close).toHaveBeenCalledTimes(3)
  await p.ready()
  window.dispatchEvent(new Event('blur'))
  expect(p.close).toHaveBeenCalledTimes(4)
  expect(p.onError).not.toHaveBeenCalled()
})

test('和声默认关闭，播放中开启仅补齐当前小节余下和声，调音量、关闭均不重播旋律', async () => {
  const steps = layout([{ midi: 62, length: 4, harmony: 'C' }], 4, 0)
  const original = structuredClone(steps)
  const p = setup(steps)
  p.tone.value = 'harmonica'
  p.toggle()
  await p.ready()
  expect(p.notes).toEqual([55])
  expect(loadSample).toHaveBeenCalledTimes(1)
  p.tick(65)
  expect(p.holdBeat.value).toBe(0)
  p.tick(555)
  expect(p.holdBeat.value).toBe(1)
  p.harmony.value = true
  await vi.waitFor(() => expect(p.notes).toEqual([55, 555, 555, 555]))
  expect(p.ends).toEqual([2055, 2055, 2055, 2055])
  const bus = p.gains.find((n) => n.gain.value === 0.3)!
  expect(bus).toBeDefined()
  p.harmonyVolume.value = 45
  await nextTick()
  expect(bus.gain.setTargetAtTime).toHaveBeenCalledWith(0.45, 0.555, 0.01)
  expect(p.notes).toHaveLength(4)
  p.harmony.value = false
  await nextTick()
  expect(bus.disconnect).toHaveBeenCalledOnce()
  p.tick(1180)
  expect(p.holdBeat.value).toBe(2)
  p.harmony.value = true
  await nextTick()
  expect(p.notes.slice(4)).toEqual([1180, 1180, 1180])
  p.tick(1580)
  expect(p.holdBeat.value).toBe(3)
  p.tick(2060)
  expect(p.holdBeat.value).toBeUndefined()
  expect(steps).toEqual(original)
  expect(p.onError).not.toHaveBeenCalled()
})

test('跨循环边界开启和声只补当前尾音与下一轮，选段从休止开始沿用小节和弦', async () => {
  const steps = layout(
    [
      { midi: 60, harmony: 'C', length: 1 },
      { midi: null, length: 1 },
      { midi: 64, length: 2 },
    ],
    4,
    0,
  )
  const p = setup(steps)
  p.range.value = { left: 1, right: 1 }
  p.loop.value = true
  p.toggle()
  await p.ready()
  p.tick(440)
  expect(p.notes).toEqual([])
  p.harmony.value = true
  await vi.waitFor(() => expect(p.notes).toEqual([440, 440, 440, 555, 555, 555]))
  expect(p.ends).toEqual([555, 555, 555, 1055, 1055, 1055])
  p.tick(650)
  expect(p.notes).toHaveLength(6)
  p.toggle()
  expect(p.close).toHaveBeenCalledOnce()
  p.bpm.value = 60
  p.toggle()
  await p.ready()
  expect(p.notes.slice(6)).toEqual([705, 705, 705])
  expect(p.ends.slice(6)).toEqual([1515, 1515, 1515])
  p.tick(1000)
  p.bpm.value = 120
  await nextTick()
  p.tick(1010)
  expect(p.notes.slice(9)).toEqual([1010, 1010, 1010])
  expect(p.ends.slice(9)).toEqual([1258, 1258, 1258])
  expect(p.onError).not.toHaveBeenCalled()
})

test('附加音所在位置不重复配和声，前后时段按相邻标记和小节边界停止', async () => {
  const steps = layout(
    [
      { midi: 60, length: 1, harmony: 'C' },
      { midi: 60, length: 1, chord: [64, 67] },
      { midi: null, length: 2, harmony: 'Dm7' },
      { midi: null, length: 1 },
    ],
    4,
    0,
  )
  const p = setup(steps)
  p.harmony.value = true
  p.toggle()
  await p.ready()
  expect(p.notes).toEqual([55, 55, 55, 55])
  expect(p.ends).toEqual([555, 555, 555, 555])
  p.tick(460)
  expect(p.notes.slice(4)).toEqual([555, 555, 555])
  p.tick(990)
  expect(p.notes.slice(7)).toEqual([1055, 1055, 1055, 1055])
  expect(p.ends.slice(7)).toEqual([2055, 2055, 2055, 2055])
  p.tick(1830)
  p.tick(2310)
  expect(p.notes).toHaveLength(11)
})

test('临时和声加载失败保留旋律，允许开关重试，暂停后迟到的采样不会发声', async () => {
  const p = setup(layout([{ midi: 60, harmony: 'C', length: 4 }], 4, 0))
  p.toggle()
  await p.ready()
  p.tick(300)
  vi.mocked(loadSample).mockRejectedValueOnce(Error())
  p.harmony.value = true
  await vi.waitFor(() => expect(p.onError).toHaveBeenCalledOnce())
  expect(p.playing.value).toBe(true)
  expect(p.notes).toEqual([55])
  p.harmony.value = false
  await nextTick()
  let resolve!: (buffer: AudioBuffer) => void
  const loading = new Promise<AudioBuffer>((r) => (resolve = r))
  vi.mocked(loadSample).mockReturnValueOnce(loading)
  p.harmony.value = true
  await nextTick()
  p.toggle()
  resolve({ duration: 2 } as AudioBuffer)
  await loading
  await new Promise((r) => setTimeout(r, 0))
  expect(p.notes).toEqual([55])
  p.toggle()
  await p.ready()
  expect(p.notes.slice(1)).toEqual([355, 355, 355, 355])
})

test('口琴循环只听所选乐句，完整跨小节长音每轮只起音一次，关闭循环后正常结束', async () => {
  const p = setup()
  p.tone.value = 'harmonica'
  p.loop.value = true
  p.range.value = { left: 2, right: 2 }
  p.toggle()
  await p.ready()
  expect(vi.mocked(loadSample).mock.calls[0][1]).toContain('harmonica-')
  p.tick(60)
  expect(p.index.value).toBe(1)
  p.tick(880)
  expect(p.index.value).toBe(2)
  p.tick(1060)
  expect(p.index.value).toBe(1)
  expect(p.notes).toEqual([55, 1055])
  p.loop.value = false
  await nextTick()
  p.tick(1950)
  expect(p.index.value).toBe(2)
  p.tick(2060)
  expect(p.index.value).toBe(-1)
  expect(p.playing.value).toBe(false)
  expect(p.onError).not.toHaveBeenCalled()
})

test('从当前音听到末尾，暂停续听锁定旧范围，重新播放采用新范围', async () => {
  const p = setup()
  p.tone.value = 'guitar'
  p.range.value = { left: 1, right: 3 }
  p.toggle()
  await p.ready()
  expect(vi.mocked(loadSample).mock.calls[0][1]).toContain('guitar-')
  p.tick(840)
  expect(p.index.value).toBe(2)
  p.toggle()
  p.range.value = { left: 0, right: 0 }
  p.toggle()
  await p.ready()
  p.tick(1120)
  expect(p.index.value).toBe(3)
  p.tick(1380)
  expect(p.playing.value).toBe(false)
  p.toggle()
  await p.ready()
  p.tick(1440)
  expect(p.index.value).toBe(0)
  p.tick(1690)
  expect(p.playing.value).toBe(false)
  expect(p.onError).not.toHaveBeenCalled()
})

test('失效选区不自动回退到全曲或产生新的起音', () => {
  const p = setup()
  p.range.value = { left: 2, right: 8 }
  p.toggle()
  expect(p.onError).toHaveBeenCalledOnce()
  expect(p.playing.value).toBe(false)
  expect(p.notes).toHaveLength(0)
})

test('作曲试听的光标经过休止和跨小节延音，整条延音只起音一次', async () => {
  const p = setup()
  p.toggle()
  await p.ready()
  p.tick(60)
  expect(p.index.value).toBe(0)
  p.tick(205)
  p.tick(310)
  expect(p.index.value).toBe(1)
  p.audible.value = true
  await nextTick()
  p.tick(405)
  p.tick(905)
  p.tick(1060)
  expect(p.index.value).toBe(2)
  p.tick(1310)
  expect(p.index.value).toBe(3)
  expect(p.notes).toEqual([305])
  expect(p.clicks).toEqual([555, 1055])
  p.tick(1560)
  expect(p.index.value).toBe(-1)
  expect(p.playing.value).toBe(false)
  expect(p.paused.value).toBe(false)
  expect(p.onError).not.toHaveBeenCalled()
})

test.each([
  { lengths: [2], attacks: [1555] },
  { lengths: [1, 1], attacks: [1555, 2055] },
])('4/4 第四拍起的同音 $lengths 跨小节后有正确的起音次数', async ({ lengths, attacks }) => {
  const steps = layout(
    [{ midi: null, length: 3 }, ...lengths.map((length) => ({ midi: 60, length }))],
    4,
    0,
  )
  const p = setup(steps)
  p.toggle()
  await p.ready()
  for (let ms = 50; ms <= 2600; ms += 50) p.tick(ms)
  expect(p.notes).toEqual(attacks)
  expect(p.playing.value).toBe(false)
})

test('暂停后按小数拍续播，变速与离开页面均清除旧音频', async () => {
  const p = setup()
  p.toggle()
  await p.ready()
  p.tick(60)
  expect(p.index.value).toBe(0)
  p.tick(680)
  p.toggle()
  expect(p.paused.value).toBe(true)
  expect(p.close).toHaveBeenCalledTimes(1)
  p.toggle()
  await vi.waitFor(() => expect(p.notes).toContain(735))
  p.tick(860)
  p.bpm.value = 60
  await nextTick()
  p.tick(1350)
  expect(p.index.value).toBe(1)
  p.tick(1370)
  expect(p.index.value).toBe(2)
  scope.stop()
  expect(p.close).toHaveBeenCalledTimes(2)
  expect(p.index.value).toBe(-1)
  expect(p.onError).not.toHaveBeenCalled()
})

test('音色尚未加载时停止、重试失败和失焦都不会留下播放状态', async () => {
  const p = setup()
  p.toggle()
  p.stop()
  vi.mocked(loadSample).mockRejectedValueOnce(Error())
  p.toggle()
  await vi.waitFor(() => expect(p.onError).toHaveBeenCalledOnce())
  expect(p.playing.value).toBe(false)
  p.toggle()
  window.dispatchEvent(new Event('blur'))
  expect(p.playing.value).toBe(false)
  expect(p.notes).toHaveLength(0)
  expect(p.close).toHaveBeenCalledTimes(3)
})
