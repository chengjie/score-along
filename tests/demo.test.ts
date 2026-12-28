import { afterEach, expect, test, vi } from 'vitest'
import { slot } from '../src/capture/bank'
import { listBanks, readEntry } from '../src/capture/library'
import { prepareDemo, useDemo } from '../src/learning/demo'
import { makeSteps } from '../src/learning/phrasing'
import { harp, reference } from '../src/music'
import { loadSample } from '../src/samples'

vi.mock('vue', async () => ({
  ...(await vi.importActual<typeof import('vue')>('vue')),
  onBeforeUnmount: vi.fn(),
}))
vi.mock('../src/tonePreference', () => ({ level: { value: 'normal' } }))
vi.mock('../src/capture/library', async () => ({
  ...(await vi.importActual<typeof import('../src/capture/library')>('../src/capture/library')),
  listBanks: vi.fn(),
  readEntry: vi.fn(),
}))
vi.mock('../src/samples', async () => ({
  ...(await vi.importActual<typeof import('../src/samples')>('../src/samples')),
  loadSample: vi.fn(),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

// Record clock positions only. No speaker, microphone, or real samples.
function audio() {
  const connect = (node: unknown) => node
  const source = () => ({
    start: vi.fn(),
    stop: vi.fn(),
    connect,
    playbackRate: { value: 1 },
    buffer: null as AudioBuffer | null,
    loop: false,
    loopStart: 0,
    frequency: { value: 0 },
  })
  const sources: ReturnType<typeof source>[] = []
  const bus = vi.fn()
  const make = () => {
    const node = source()
    sources.push(node)
    return node
  }
  const ctx = {
    currentTime: 0,
    state: 'running',
    destination: {},
    resume: vi.fn(),
    close: vi.fn(async () => {}),
    createGain: () => ({
      connect: bus,
      gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() },
    }),
    createBufferSource: make,
    createOscillator: make,
    createBuffer: () => ({ duration: 2, copyToChannel: vi.fn() }),
  }
  vi.mocked(loadSample).mockResolvedValue({ duration: 2 } as AudioBuffer)
  return { sources, bus, clock: ctx, ctx: ctx as unknown as AudioContext, output: {} as AudioNode }
}

test('相邻调度窗口覆盖一次，休止不发声，选段与下一轮按各自时钟排程', async () => {
  const { ctx, output, sources, bus } = audio()
  const steps = makeSteps([
    [69, 3],
    [null, 1],
    [69, 1],
    [69, 1],
    [69, 2],
  ])
  const voice = await prepareDemo(ctx, steps, 1, 3, 440, 'piano')
  expect(loadSample).toHaveBeenCalledTimes(1)
  voice.schedule(0, 1, 10, 0.5, output)
  expect(sources).toHaveLength(0)
  voice.schedule(1, 1.1, 10, 0.5, output)
  expect(sources[0].stop).toHaveBeenCalledWith(11)
  voice.schedule(1.1, 2, 10, 0.5, output)
  voice.schedule(2, 3, 10, 0.5, output)
  voice.schedule(0, 3, 11.5, 0.75, output)
  expect(sources.map((s) => s.start.mock.calls[0][0])).toEqual([10.5, 11, 12.25, 13])
  expect(bus.mock.calls.map(([node]) => node)).toEqual([output, output, output, output])
  expect(loadSample).toHaveBeenCalledTimes(1)
})

test('延音合并为一次，暂停恢复只补齐剩余时长，末端不重触发', async () => {
  const { ctx, output, sources } = audio()
  const steps = makeSteps([
    [69, 2],
    [69, 1],
    [null, 1],
  ])
  steps[0].tieOut = steps[1].tieIn = true
  const voice = await prepareDemo(ctx, steps, 0, 2, 442, 'pure')
  voice.schedule(0, 1, 2, 0.5, output)
  voice.schedule(1, 4, 2, 0.5, output)
  expect(sources).toHaveLength(1)
  expect(sources[0].frequency.value).toBe(442)
  expect(sources[0].stop).toHaveBeenCalledWith(3.5)
  voice.schedule(2, 2.1, -0.75, 0.5, output, true)
  voice.schedule(2.1, 3, -0.75, 0.5, output)
  voice.schedule(3, 4, 20, 1, output, true)
  expect(sources).toHaveLength(2)
  expect(sources[1].start).toHaveBeenCalledWith(0.25)
  expect(sources[1].stop).toHaveBeenCalledWith(0.75)
})

test('连续窗口共用位置，精确在上次窗口末尾换速仍补齐和弦，跳过和倒退均重新定位', async () => {
  const { ctx, output, sources } = audio()
  const steps = makeSteps([
    [60, 2],
    [null, 1],
    [64, 1],
    [67, 1],
  ])
  steps[0].chord = [64, 67]
  const voice = await prepareDemo(ctx, steps, 0, 3, 440, 'pure')
  voice.schedule(0, 1, 0, 1, output)
  voice.schedule(1, 2, 1, 0.5, output, true)
  voice.schedule(2, 3, 1, 0.5, output)
  voice.schedule(4, 5, 1, 0.5, output)
  voice.schedule(3, 4, 4, 0.5, output)
  voice.schedule(4, 5, 4, 0.5, output)
  expect(sources.map((s) => s.start.mock.calls[0][0])).toEqual([0, 0, 0, 1.5, 1.5, 1.5, 3, 5.5, 6])
  expect(sources.map((s) => s.stop.mock.calls[0][0])).toEqual([2, 2, 2, 2, 2, 2, 3.5, 6, 6.5])
})

test('单个和弦的显式和弦音共用相同起止点', async () => {
  const { ctx, output, sources } = audio()
  const steps = makeSteps([[60, 1]])
  steps[0].chord = [64, 67]
  const voice = await prepareDemo(ctx, steps, 0, 0, 440, 'pure')
  voice.schedule(0.5, 1, 2, 1, output, true)
  expect(sources.map((s) => s.frequency.value)).toEqual([60, 64, 67].map((m) => reference(m, 440)))
  for (const source of sources) {
    expect(source.start).toHaveBeenCalledWith(2.5)
    expect(source.stop).toHaveBeenCalledWith(3)
  }
})

test('保留同音不同孔路线与逐次轮换，连用同一录音复用缓冲区', async () => {
  const { ctx, output, sources } = audio()
  const reeds = [4, 5].map((hole) => ({ hole, slide: false, draw: false }))
  const slots = reeds.map((r) => slot(r, 'normal'))
  const take = (hz: number) => ({ rate: 44100, hz, pcm: new Int16Array(12), loop: 4 })
  vi.stubGlobal('localStorage', { getItem: () => 'example' })
  vi.mocked(listBanks).mockResolvedValue([{ id: 'example', name: '测试', topD: false, slots }])
  vi.mocked(readEntry).mockImplementation(async (_, key) =>
    key === slots[0] ? { key, ...take(521), variations: [take(522)] } : { key, ...take(523) },
  )
  const steps = makeSteps([
    [72, 1],
    [72, 1],
  ])
  const voice = await prepareDemo(ctx, steps, 0, 1, 440, 'harmonica', reeds)
  for (let lap = 0; lap < 3; lap++) voice.schedule(0, 2, lap * 2, 1, output)
  expect(readEntry).toHaveBeenCalledTimes(2)
  expect(loadSample).not.toHaveBeenCalled()
  expect(sources.map((s) => s.playbackRate.value)).toEqual(
    [521, 523, 522, 523, 521, 523].map((hz) => reference(72, 440) / hz),
  )
  expect(sources[0].buffer).not.toBe(sources[2].buffer)
  expect(sources[0].buffer).toBe(sources[4].buffer)
  expect(sources[0].loopStart).toBe(4 / 44100)
})

test.each([false, true])('口琴音色按吹吸、推键和音高复用，末孔高音 D 选项 %s', async (topD) => {
  const { ctx, output, sources } = audio()
  const reeds = [
    { hole: 5, draw: false, slide: false },
    { hole: 5, draw: true, slide: false },
    { hole: 5, draw: true, slide: true },
    { hole: 12, draw: true, slide: true },
  ]
  const slots = reeds.map((reed) => slot(reed, 'normal'))
  vi.stubGlobal('localStorage', { getItem: () => 'reeds' })
  vi.mocked(listBanks).mockResolvedValue([{ id: 'reeds', name: '测试', topD, slots }])
  vi.mocked(readEntry).mockImplementation(async (_, key) => ({
    key,
    hz: 300 + key,
    rate: 44100,
    pcm: new Int16Array(8),
    loop: 4,
  }))
  const routes = [...reeds, ...reeds.map((r) => ({ ...r }))]
  const steps = makeSteps(routes.map((r) => [harp(r, topD), 1]))
  const voice = await prepareDemo(ctx, steps, 0, steps.length - 1, 440, 'harmonica', routes)
  voice.schedule(0, steps.length, 1, 0.5, output)
  expect(readEntry).toHaveBeenCalledTimes(reeds.length)
  expect(loadSample).not.toHaveBeenCalled()
  expect(sources.map((s) => s.playbackRate.value)).toEqual(
    routes.map((r) => reference(harp(r, topD), 440) / (300 + slot(r, 'normal'))),
  )
})

test('过期和取消的排程不启动音源，包括延迟解码报错', async () => {
  const { ctx, clock, output, sources } = audio()
  const steps = makeSteps([[69, 1]])
  let live = true
  const voice = await prepareDemo(ctx, steps, 0, 0, 440, 'piano', undefined, () => live)
  clock.currentTime = 3
  voice.schedule(0, 1, 1, 1, output)
  vi.mocked(loadSample).mockRejectedValueOnce(new Error('closed'))
  const pending = prepareDemo(ctx, steps, 0, 0, 440, 'piano', undefined, () => live)
  live = false
  const discarded = await pending
  discarded.schedule(0, 1, 10, 1, output)
  voice.schedule(0, 1, 10, 1, output)
  expect(sources).toHaveLength(0)
})

function preview() {
  const { clock, sources } = audio()
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal(
    'AudioContext',
    class {
      constructor() {
        return clock
      }
    },
  )
  let next!: () => void
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
    next = cb
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  return { clock, sources, demo: useDemo(), advance: () => next() }
}

test('独立试听仍使用原接口，完成后关闭音频上下文并回调一次', async () => {
  const { clock, sources, demo, advance } = preview(),
    move = vi.fn(),
    finish = vi.fn()
  await demo.play(
    makeSteps([
      [null, 1],
      [69, 2],
    ]),
    1,
    1,
    120,
    440,
    'pure',
    move,
    finish,
  )
  expect(demo.active.value).toBe(true)
  expect(move).toHaveBeenLastCalledWith(1)
  expect(sources[0].start).toHaveBeenCalledWith(0.11)
  clock.currentTime = 1.2
  advance()
  expect(demo.active.value).toBe(false)
  expect(clock.close).toHaveBeenCalledOnce()
  expect(finish).toHaveBeenCalledOnce()
})

test('独立试听中断后终止调度并释放设备，迟到的帧不会误报播放完成', async () => {
  const { clock, demo, advance } = preview()
  const finish = vi.fn()
  await demo.play(makeSteps([[60, 1]]), 0, 0, 120, 440, 'pure', undefined, finish)
  clock.state = 'suspended'
  advance()
  clock.currentTime = 2
  advance()
  expect(demo.active.value).toBe(false)
  expect(demo.error.value).toContain('失败')
  expect(clock.close).toHaveBeenCalledOnce()
  expect(finish).not.toHaveBeenCalled()
})
