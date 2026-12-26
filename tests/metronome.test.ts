import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MetronomePlayer,
  meterDefaults,
  readMetronome,
  type MetronomeSettings,
  type MetronomeFrame,
} from '../src/learning/metronome'

function setup(overrides: Partial<MetronomeSettings> = {}) {
  vi.useFakeTimers()
  let now = 0
  const events: { time: number; level: number; cancelled: boolean }[] = []
  const close = vi.fn(async () => {})
  const resume = vi.fn(async () => {})
  const bus = { gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() }
  class TestAudio {
    static state = 'running'
    get currentTime() {
      return now
    }
    get state() {
      return TestAudio.state
    }
    destination = {}
    close = close
    resume = resume
    sampleRate = 44100
    createBuffer(_: number, n: number) {
      return { getChannelData: () => new Float32Array(n) }
    }
    createGain() {
      return { ...bus, gain: { value: 0 } }
    }
    createBufferSource() {
      const event = { time: 0, level: 0, cancelled: false }
      return {
        connect(g: typeof bus) {
          event.level = g.gain.value
          return g
        },
        start(time: number) {
          event.time = time
          events.push(event)
        },
        stop() {
          event.cancelled = true
        },
      }
    }
  }
  vi.stubGlobal('AudioContext', TestAudio)
  const move = vi.fn<(f: MetronomeFrame) => void>(),
    finish = vi.fn(),
    error = vi.fn()
  const player = new MetronomePlayer(move, finish, error)
  const settings = readMetronome(JSON.stringify(overrides))
  const tick = (time: number) => {
    now = time
    vi.advanceTimersByTime(20)
  }
  const advance = (time: number) => {
    while (now + 0.1 < time) tick(now + 0.1)
    tick(time)
  }
  const audible = () => events.filter((e) => !e.cancelled)
  return {
    player,
    settings,
    tick,
    advance,
    audible,
    TestAudio,
    resume,
    close,
    finish,
    error,
    bus,
    latest: () => move.mock.calls.at(-1)![0],
    onsets: () => audible().map((e) => Math.round((e.time - 0.04) * 1000)),
    start: async () => {
      player.start(settings)
      await Promise.resolve()
    },
  }
}

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('独立节拍器', () => {
  it('校验本地选项和分拍长度，默认重音不会被原地修改污染', () => {
    const defaults = readMetronome(null)
    expect(readMetronome('{')).toEqual(defaults)
    expect(
      readMetronome(
        JSON.stringify({
          bpm: 0,
          meter: 'constructor',
          click: '__proto__',
          divisions: [3, 3],
          accents: [3, 2],
          everyBars: 0,
          soundBars: 3.1,
          silentBars: -1,
          volume: 200,
          timer: 'false',
          minutes: 9999,
          increment: 21,
          target: 201,
        }),
      ),
    ).toEqual(defaults)
    expect(
      readMetronome(
        JSON.stringify({ meter: '3/4', accents: [0, 7, 3], divisions: [1, 3, -2], volume: 0 }),
      ),
    ).toMatchObject({ meter: '3/4', accents: [0, 1, 3], divisions: [1, 3, 1], volume: 0 })
    defaults.accents.fill(0)
    expect(meterDefaults('4/4')).toEqual([3, 1, 2, 1])
  })

  it('细分单独排程，静音拍连同细分跳过，下小节不重复首拍', async () => {
    const p = setup({ bpm: 120, accents: [3, 0, 2, 1], divisions: [1, 4, 3, 2] })
    await p.start()
    p.advance(2.05)
    expect(p.onsets()).toEqual([0, 1000, 1167, 1333, 1500, 1750, 2000])
    expect(p.audible().map((e) => e.level)).toEqual([1, 0.72, 0.22, 0.22, 0.48, 0.22, 1])
    expect(p.latest()).toMatchObject({ bar: 1, beat: 0, silent: false })
  })

  it('六八拍按四分音符速度计时，第 1、4 拍分组', async () => {
    const p = setup({ meter: '6/8', bpm: 120 })
    await p.start()
    p.advance(1.55)
    expect(p.onsets()).toEqual([0, 250, 500, 750, 1000, 1250, 1500])
    expect(p.audible().map((e) => e.level)).toEqual([1, 0.48, 0.48, 0.72, 0.48, 0.48, 1])
  })

  it('跨小节静音仍计拍提速，达到上限后不再加速', async () => {
    const p = setup({
      meter: '2/4',
      bpm: 100,
      ramp: true,
      everyBars: 1,
      increment: 20,
      target: 125,
      gaps: true,
      soundBars: 1,
      silentBars: 1,
    })
    await p.start()
    p.advance(1.25)
    expect(p.latest()).toMatchObject({ bar: 1, bpm: 120, silent: true })
    p.advance(2.25)
    expect(p.latest()).toMatchObject({ bar: 2, bpm: 125, silent: false })
    p.advance(4.17)
    expect(p.latest()).toMatchObject({ bar: 4, bpm: 125, silent: false })
    expect(p.onsets()).toEqual([0, 600, 2200, 2680, 4120])
    p.tick(60)
    expect(
      p
        .audible()
        .slice(5)
        .every((e) => e.time >= 60),
    ).toBe(true)
  })

  it('手调速度时保留拍相、时长，撤销旧排程，从新速度继续提速', async () => {
    const p = setup({ meter: '2/4', bpm: 120, ramp: true, everyBars: 1, increment: 10, target: 160 })
    await p.start()
    p.advance(0.44)
    expect(p.onsets()).toEqual([0, 500])
    const next = { ...p.settings, bpm: 60 }
    p.player.update(next)
    expect(p.latest().phase).toBeCloseTo(0.8)
    expect(p.latest().elapsed).toBeCloseTo(0.4)
    p.advance(0.54)
    p.player.update({ ...next, click: 'tick', volume: 0 })
    p.player.update({ ...next, click: 'tick' })
    p.advance(1.65)
    expect(p.onsets()).toEqual([0, 600, 1600])
    expect(p.latest()).toMatchObject({ bar: 1, beat: 0, bpm: 70 })
    expect(p.latest().elapsed).toBeCloseTo(1.61)
    p.player.update(next, true)
    expect(p.latest()).toMatchObject({ bar: 1, beat: 0, bpm: 60 })
    expect(p.latest().elapsed).toBeCloseTo(1.61)
  })

  it('计时到点释放资源且不多排一拍', async () => {
    const p = setup({ timer: true, minutes: 1, bpm: 120 })
    await p.start()
    p.advance(60.04)
    expect(p.onsets()).toHaveLength(120)
    expect(p.onsets().at(-1)).toBe(59500)
    expect(p.finish).toHaveBeenCalledOnce()
    expect(p.close).toHaveBeenCalledOnce()
    expect(p.bus.disconnect).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('置顶时主窗口被遮挡，提前排程并在恢复时保持拍点唯一', async () => {
    const doc = Object.assign(new EventTarget(), { hidden: false })
    vi.stubGlobal('document', doc)
    const p = setup({ bpm: 120 })
    await p.start()
    p.tick(0.1)
    doc.hidden = true
    doc.dispatchEvent(new Event('visibilitychange'))
    expect(p.onsets()).toEqual([0, 500, 1000, 1500])
    p.tick(1.1)
    doc.hidden = false
    doc.dispatchEvent(new Event('visibilitychange'))
    p.advance(3.05)
    expect(p.onsets()).toEqual([0, 500, 1000, 1500, 2000, 2500, 3000])
    p.player.stop()
  })

  it('切拍号从新小节开始，计时仍按原始起点结束', async () => {
    const p = setup({ bpm: 120, timer: true, minutes: 1 })
    await p.start()
    p.tick(59.9)
    p.player.update({ ...p.settings, meter: '3/4', accents: [3, 1, 1], divisions: [1, 1, 1] })
    expect(p.latest()).toMatchObject({ bar: 0, beat: 0, phase: 0 })
    expect(p.latest().elapsed).toBeCloseTo(59.86)
    p.tick(60.04)
    expect(p.finish).toHaveBeenCalledOnce()
  })

  it('音频恢复长时间没有响应时退出并提示错误', async () => {
    const p = setup()
    p.resume.mockImplementationOnce(() => new Promise<void>(() => {}))
    await p.start()
    vi.advanceTimersByTime(5000)
    expect(p.error).toHaveBeenCalledOnce()
    expect(p.onsets()).toHaveLength(0)
    expect(p.close).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('等待启动时取消，旧回调不能影响下一次启动', async () => {
    const p = setup()
    let reject!: () => void
    p.resume.mockImplementationOnce(
      () =>
        new Promise<void>((_, fail) => {
          reject = () => fail(Error())
        }),
    )
    p.player.start(p.settings)
    p.player.start(p.settings)
    expect(p.resume).toHaveBeenCalledOnce()
    p.player.stop()
    await p.start()
    reject()
    await vi.advanceTimersByTimeAsync(20)
    expect(p.error).not.toHaveBeenCalled()
    expect(p.onsets()).toEqual([0])
    p.TestAudio.state = 'suspended'
    p.tick(1)
    expect(p.error).toHaveBeenCalledOnce()
    expect(p.close).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })
})
