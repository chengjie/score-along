import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DemoVoice } from '../src/learning/demo'
import { scoreMeter } from '../src/learning/scoreMeter'
import {
  ScorePlayer,
  readRhythm,
  leadLength,
  locate,
  scheduleRange,
  type PlayerFrame,
} from '../src/learning/scorePlayback'

const meter = (beats = 2, unit = 1) =>
  scoreMeter(
    [
      {
        bar: '1',
        start: 0,
        length: beats * unit,
        beats,
        unit,
        offset: 0,
        tieIn: false,
        tieOut: false,
        midi: null,
        name: '休止',
        slur: '',
      },
    ],
    0,
    0,
  )

class Route {
  gain = { value: 1 }
  output?: unknown
  disconnected = false
  connect<T>(target: T) {
    this.output = target
    return target
  }
  disconnect() {
    this.disconnected = true
  }
}

type Options = ConstructorParameters<typeof ScorePlayer>[0]

// Drive both the monotonic clock and the audio clock without platform output.
// A source records the scheduled onset, not the time it entered the queue.
function setup(change: Partial<Options> = {}, shareInput = false, demoError?: () => void) {
  const routes: Route[] = [],
    events: { time: number; level: Route }[] = []
  const frames = new Map<number, FrameRequestCallback>()
  let serial = 0,
    now = 0
  const ctx = {
    get currentTime() {
      return now
    },
    state: 'running',
    sampleRate: 44100,
    destination: {},
    resume: vi.fn(async () => {}),
    close: vi.fn(async () => {
      ctx.state = 'closed'
    }),
    createGain: () => {
      const route = new Route()
      routes.push(route)
      return route
    },
    createBuffer(_channels: number, n: number) {
      return { getChannelData: () => new Float32Array(n) }
    },
    createBufferSource() {
      let level: Route
      return {
        connect(output: Route) {
          level = output
          return level
        },
        start(time: number) {
          events.push({ time, level })
        },
      }
    },
  }
  vi.stubGlobal(
    'AudioContext',
    class {
      constructor() {
        return ctx
      }
    },
  )
  vi.stubGlobal('performance', { now: () => now * 1000 })
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => {
    frames.set(++serial, frame)
    return serial
  })
  vi.stubGlobal('cancelAnimationFrame', (n: number) => frames.delete(n))
  const options: Options = {
    meter: meter(),
    bpm: 120,
    position: 0,
    lap: 0,
    lead: 0,
    loop: false,
    rhythm: readRhythm(null),
    sharedOutput: shareInput ? (ctx as unknown as AudioContext) : undefined,
    ...change,
  }
  const finish = vi.fn(),
    error = vi.fn(),
    move = vi.fn<(frame: PlayerFrame) => void>()
  const player = new ScorePlayer(options, { move, error, finish, demoError })
  function tick(t: number) {
    now = t
    const batch = [...frames.values()]
    frames.clear()
    batch.forEach((frame) => frame(now * 1000))
  }
  function advance(t: number) {
    while (now + 0.05 < t) tick(now + 0.05)
    tick(t)
  }
  return {
    ctx,
    events,
    frames,
    player,
    finish,
    error,
    move,
    advance,
    tick,
    time: (t: number) => {
      now = t
    },
    latest: () => move.mock.calls.at(-1)?.[0],
    buses: () => routes.filter((r) => r.output === ctx.destination),
    onsets: () => events.map((e) => Math.round(e.time * 1000)),
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('限次循环与轮间休息', () => {
  it('按整遍计数，只在遍与遍之间休息，不重复预备也不多等最后一轮', async () => {
    const p = setup({ loop: true, repeatCount: 2, restSeconds: 2, lead: 2 })
    await p.player.start()
    p.advance(2.555)
    expect(p.latest()).toMatchObject({ lap: 1, position: 0, lead: 0 })
    expect(p.latest()?.restRemaining).toBeCloseTo(1.5)
    expect(p.onsets()).toEqual([55, 555, 1055, 1555])
    p.advance(4.155)
    expect(p.latest()).toMatchObject({ lap: 1, lead: 0 })
    expect(p.latest()?.position).toBeCloseTo(0.2)
    expect(p.latest()?.restRemaining).toBeUndefined()
    p.advance(5.056)
    expect(p.onsets()).toEqual([55, 555, 1055, 1555, 4055, 4555])
    expect(p.finish).toHaveBeenCalledOnce()
    expect(p.frames.size).toBe(0)
    expect(p.error).not.toHaveBeenCalled()
  })

  it('计时窗口跨过轮末时，示范不进休息区间，下一轮和首拍对齐', async () => {
    const schedule = vi.fn<DemoVoice['schedule']>()
    const p = setup({
      loop: true,
      repeatCount: 3,
      restSeconds: 2,
      position: 1,
      rhythm: { ...readRhythm(null), demoEnabled: true },
      load: async () => ({ schedule }),
    })
    await p.player.start()
    p.advance(6.56)
    expect(p.onsets()).toEqual([55, 2555, 3055, 5555, 6055])
    const first = new Set<number>()
    for (const [a, b, origin] of schedule.mock.calls) {
      expect(a).toBeGreaterThanOrEqual(0)
      expect(b).toBeLessThanOrEqual(2)
      expect(b).toBeGreaterThan(a)
      first.add(Math.round(origin * 1000))
    }
    expect([...first]).toEqual([-445, 2555, 5555])
    expect(p.finish).toHaveBeenCalledOnce()
  })

  it('休息期间变速保持剩余秒数，下一遍按新速度且不补发', async () => {
    const p = setup({ loop: true, repeatCount: 2, restSeconds: 2 })
    await p.player.start()
    p.advance(1.555)
    p.player.update(60, true, readRhythm(null))
    p.advance(2.055)
    expect(p.latest()?.restRemaining).toBeCloseTo(1)
    p.advance(3.555)
    expect(p.latest()?.position).toBeCloseTo(0.5)
    p.advance(5.06)
    expect(p.onsets()).toEqual([55, 555, 3055, 4055])
    expect(p.finish).toHaveBeenCalledOnce()
  })

  it('暂停后从剩余的休息时间恢复，保持原来的总遍数', async () => {
    const p = setup({ loop: true, repeatCount: 3, restSeconds: 5 })
    await p.player.start()
    p.advance(10.555)
    const frame = p.latest()!
    expect(frame.lap).toBe(2)
    expect(frame.restRemaining).toBeCloseTo(1.5)
    p.player.stop()
    const q = setup({
      loop: true,
      repeatCount: 3,
      restSeconds: 5,
      lap: frame.lap,
      position: frame.position,
      restRemaining: frame.restRemaining,
    })
    await q.player.start()
    q.advance(1.2)
    expect(q.latest()?.restRemaining).toBeCloseTo(0.3)
    expect(q.onsets()).toEqual([])
    q.advance(2.51)
    expect(q.onsets()).toEqual([1500, 2000])
    expect(q.finish).toHaveBeenCalledOnce()
  })

  it('休息期间调整间隔按已休息时间折算，关闭循环立即收尾', async () => {
    const p = setup({ loop: true, restSeconds: 2 })
    await p.player.start()
    p.advance(1.555)
    p.player.update(120, true, readRhythm(null), 3, 5)
    p.advance(2.055)
    expect(p.latest()?.restRemaining).toBeCloseTo(4)
    p.player.update(120, false, readRhythm(null))
    expect(p.finish).toHaveBeenCalledOnce()
    expect(p.frames.size).toBe(0)
    expect(p.onsets()).toEqual([55, 555])
  })

  it('无限循环时静默挑战不把休息算作小节', async () => {
    const p = setup({
      loop: true,
      repeatCount: 0,
      restSeconds: 2,
      rhythm: { ...readRhythm(null), mode: 'challenge' },
    })
    await p.player.start()
    p.advance(6.155)
    expect(p.latest()).toMatchObject({ lap: 2, silent: true })
    p.advance(12.1)
    expect(p.onsets()).toEqual([55, 555, 3055, 3555, 12055])
    expect(p.finish).not.toHaveBeenCalled()
    p.player.stop()
  })

  it('短选段即使预排窗口覆盖数轮也不会超出遍数', async () => {
    const p = setup({ loop: true, meter: meter(1, 1 / 16), repeatCount: 3 })
    await p.player.start()
    p.advance(0.2)
    expect(p.onsets()).toEqual([55, 86, 118])
    expect(p.finish).toHaveBeenCalledOnce()
  })

  it('三连音时值的连续十遍不会预排第十一遍的首拍', async () => {
    const p = setup({ loop: true, meter: meter(1, 1 / 3), repeatCount: 10 })
    await p.player.start()
    p.advance(1.75)
    expect(p.onsets()).toHaveLength(10)
    expect(p.finish).toHaveBeenCalledOnce()
  })

  it('单遍忽略循环设置', async () => {
    const p = setup({ loop: false, repeatCount: 5, restSeconds: 10 })
    await p.player.start()
    p.advance(1.06)
    expect(p.onsets()).toEqual([55, 555])
    expect(p.finish).toHaveBeenCalledOnce()
  })
})

describe('节拍设置与预备', () => {
  it('旧示范模式迁移到跟谱练习，分别保留节拍和示范音设置', () => {
    const migrated = readRhythm('{"mode":"demo","demoVolume":39,"audible":false}')
    expect(migrated).toMatchObject({ mode: 'beat', demoEnabled: true, demoVolume: 39, audible: false })
    expect(readRhythm(JSON.stringify(migrated))).toEqual(migrated)
    expect(readRhythm('{"mode":"beat","demoVolume":80}').demoEnabled).toBe(false)
    expect(readRhythm('{"demoEnabled":"true"}').demoEnabled).toBe(false)
  })
  it('损坏值逐项回退，保留有效档位和两个独立音量的边界', () => {
    const defaults = readRhythm(null)
    for (const raw of ['{', 'null', '1', '[]']) expect(readRhythm(raw)).toEqual(defaults)
    expect(
      readRhythm(
        JSON.stringify({
          mode: 'constructor',
          click: '__proto__',
          audible: 'true',
          division: 2.5,
          lead: 'bad',
          volume: -1,
          demoVolume: 101,
          voice: 'x',
        }),
      ),
    ).toEqual(defaults)
    const options = {
      ...defaults,
      mode: 'challenge',
      click: 'tick',
      audible: false,
      division: 3,
      lead: 'off',
      volume: 0,
      demoVolume: 100,
      voice: 'piano',
    }
    expect(readRhythm(JSON.stringify(options))).toEqual(options)
  })
  it('预备长度按拍号换算，倒数时光标不前进', () => {
    const m = meter(6, 0.5)
    expect(leadLength(m, 0, 'bar')).toBe(3)
    expect(leadLength(m, 0, 'two')).toBe(1)
    expect(leadLength(m, 0, 'off')).toBe(0)
    expect(locate(m, 0.75, 3, -2.25, true)).toMatchObject({
      position: 0.75,
      lap: 0,
      lead: 5,
      meter: { beat: 2 },
      silent: false,
    })
    expect(locate(m, 0.75, 3, 0, true)).toMatchObject({ position: 0.75, lead: 0, meter: { beat: 2 } })
  })
  it('跨圈窗口边界上的浮点尾差不漏首拍或重复发声', () => {
    const m = meter(1)
    const hits: number[] = []
    const boundaries = [0.9, 1 + 1e-15, 1.5, 2 - 1e-15, 2.1]
    boundaries.slice(1).forEach((end, i) => {
      scheduleRange(m.length, boundaries[i], end, (lap, a, b) => {
        for (const tick of m.ticks(a, b, 1)) hits.push(lap + tick.time)
      })
    })
    expect(hits).toEqual([1, 2])
  })
  it('非法时钟或超出安全整数的循环不能重复调度', () => {
    const visit = () => expect.fail('异常窗口不应进入循环')
    scheduleRange(1, 0, Infinity, visit)
    scheduleRange(1, NaN, 1, visit)
    scheduleRange(1, 2 ** 54, 2 ** 55, visit)
  })
})

describe('跟奏中独立开关示范音', () => {
  const off = { ...readRhythm(null), demoVolume: 35 }
  const on = { ...off, demoEnabled: true }
  it('关闭时不加载，加入时接上当前音，反复开关不改拍位、不重打预排的节拍', async () => {
    const schedule = vi.fn<DemoVoice['schedule']>()
    const load = vi.fn(async () => ({ schedule }))
    const p = setup({ rhythm: off, load })
    await p.player.start()
    expect(load).not.toHaveBeenCalled()
    p.advance(0.455)
    const [clicks] = p.buses()
    expect(p.onsets()).toEqual([55, 555])
    p.player.update(120, false, on)
    await vi.waitFor(() => expect(schedule).toHaveBeenCalledOnce())
    const [a, b, origin, period, bus, resume] = schedule.mock.calls[0]
    expect(a).toBeCloseTo(0.8)
    expect(b).toBeGreaterThan(1)
    expect(origin + a * period).toBeCloseTo(0.455)
    expect(bus).toBe(p.buses()[1])
    expect(resume).toBe(true)
    expect(p.buses()[1].gain.value).toBeCloseTo(0.35)
    p.player.update(120, false, off)
    expect(p.buses()[1].disconnected).toBe(true)
    p.advance(0.655)
    expect(schedule).toHaveBeenCalledOnce()
    p.player.update(120, false, on)
    expect(load).toHaveBeenCalledOnce()
    expect(schedule.mock.calls[1][0]).toBeCloseTo(1.2)
    expect(p.buses()[2].gain.value).toBeCloseTo(0.35)
    expect(clicks.disconnected).toBe(false)
    p.advance(1.06)
    expect(p.onsets()).toEqual([55, 555])
    expect(p.finish).toHaveBeenCalledOnce()
  })

  it('预备拍期间打开示范，不提前出声，正式首音按原时钟进入', async () => {
    const schedule = vi.fn<DemoVoice['schedule']>()
    const p = setup({ rhythm: off, lead: 2, load: async () => ({ schedule }) })
    await p.player.start()
    p.advance(0.955)
    p.player.update(120, false, on)
    await vi.waitFor(() => expect(schedule).toHaveBeenCalledOnce())
    const [a, , origin] = schedule.mock.calls[0]
    expect(a).toBe(0)
    expect(origin).toBeCloseTo(1.055)
    expect(p.onsets()).toEqual([55, 555, 1055])
    p.player.stop()
  })

  it('首音加载未完成时关掉示范可立即开练，迟到的音色不能覆盖新的示范声', async () => {
    let resolve!: (voice: DemoVoice) => void
    const stale = vi.fn<DemoVoice['schedule']>()
    const schedule = vi.fn<DemoVoice['schedule']>()
    const load = vi
      .fn<NonNullable<Options['load']>>()
      .mockImplementationOnce(() => new Promise((done) => (resolve = done)))
      .mockResolvedValue({ schedule })
    const p = setup({ rhythm: on, load })
    const start = p.player.start()
    await Promise.resolve()
    p.player.update(120, false, off)
    await start
    expect(load.mock.calls[0][1]()).toBe(false)
    expect(p.onsets()).toEqual([55])
    p.advance(0.2)
    p.player.update(120, false, { ...on, voice: 'flute' })
    expect(load.mock.calls[1][2]).toBe('flute')
    resolve({ schedule: stale })
    await vi.waitFor(() => expect(schedule).toHaveBeenCalled())
    p.advance(1.06)
    expect(stale).not.toHaveBeenCalled()
    expect(p.finish).toHaveBeenCalledOnce()
  })

  it('跟谱示范加载失败不打断节拍，单独试听失败则退出', async () => {
    const load = vi.fn(async () => {
      throw Error('no sample')
    })
    const demoError = vi.fn()
    const p = setup({ rhythm: on, load }, false, demoError)
    await p.player.start()
    expect(demoError).toHaveBeenCalledOnce()
    expect(p.error).not.toHaveBeenCalled()
    p.advance(1.06)
    expect(p.onsets()).toEqual([55, 555])
    expect(p.finish).toHaveBeenCalledOnce()
    const q = setup({ rhythm: on, load })
    await q.player.start()
    expect(q.error).toHaveBeenCalledOnce()
    expect(q.frames.size).toBe(0)
  })
})

describe('跟谱时钟', () => {
  it.each([0, -1, NaN, Infinity])('启动和播放中变速均拒绝异常速度 %s', async (bpm) => {
    const initial = setup({ bpm })
    await initial.player.start()
    expect(initial.error).toHaveBeenCalledOnce()
    expect(initial.ctx.resume).not.toHaveBeenCalled()
    expect(initial.frames.size).toBe(0)
    const running = setup()
    await running.player.start()
    running.player.update(bpm, false, readRhythm(null))
    expect(running.error).toHaveBeenCalledOnce()
    expect(running.ctx.close).toHaveBeenCalledOnce()
    expect(running.frames.size).toBe(0)
  })
  it.each([0, 4])('等音频时钟到达第一声再亮拍，预备长度 %i', async (lead) => {
    const p = setup({ meter: meter(4), lead })
    await p.player.start()
    const start = p.events[0].time
    expect(p.latest()?.beforeFirstTick).toBe(true)
    p.tick(start - 0.001)
    expect(p.latest()?.beforeFirstTick).toBe(true)
    p.tick(start)
    expect(p.latest()).toMatchObject({ beforeFirstTick: false, lead, position: 0, meter: { beat: 1 } })
    p.advance(start + lead * 0.5)
    expect(p.latest()).toMatchObject({ beforeFirstTick: false, lead: 0, meter: { beat: 1 } })
    p.advance(start + (lead + 1) * 0.5 - 0.001)
    expect(p.latest()?.meter.beat).toBe(1)
    p.advance(start + (lead + 1) * 0.5)
    expect(p.latest()?.meter.beat).toBe(2)
    expect(p.onsets().slice(lead, lead + 2)).toEqual([55 + lead * 500, 555 + lead * 500])
    p.player.stop()
  })
  it('三连音后点选正拍，浮点尾差不漏首声，也不提前打真正的弱起', async () => {
    const position = 8 + 1 / 3 + 1 / 3 + 1 / 3
    expect(position).toBeGreaterThan(9)
    const p = setup({ meter: meter(12), position, lead: 4 })
    await p.player.start()
    p.advance(2.6)
    expect(p.onsets()).toEqual([55, 555, 1055, 1555, 2055, 2555])
    p.player.stop()
    const q = setup({ meter: meter(12), position: 9.001 })
    await q.player.start()
    q.advance(0.61)
    expect(q.onsets()).toHaveLength(1)
    expect(q.events[0].time).toBeCloseTo(0.5545)
    q.player.stop()
  })
  it('临近正式首拍开声音只补未来的节拍，不重排示范或重复打拍', async () => {
    const schedule = vi.fn<DemoVoice['schedule']>()
    const rhythm = { ...readRhythm(null), demoEnabled: true }
    const muted = { ...rhythm, audible: false }
    const p = setup({ meter: meter(4), lead: 4, rhythm: muted, load: async () => ({ schedule }) })
    await p.player.start()
    p.advance(1.955)
    expect(p.onsets()).toEqual([])
    expect(schedule).toHaveBeenCalled()
    schedule.mockClear()
    p.player.update(120, false, rhythm)
    p.player.update(120, false, muted)
    p.player.update(120, false, rhythm)
    expect(schedule).not.toHaveBeenCalled()
    expect(p.onsets()).toEqual([2055])
    p.advance(2.56)
    expect(p.onsets()).toEqual([2055, 2555])
    p.player.stop()
  })
  it('循环接缝第一拍和首音同时换遍，末拍结束不闪回首音', async () => {
    const p = setup({ meter: meter(4), lead: 4, loop: true, repeatCount: 2 })
    await p.player.start()
    p.advance(4.054)
    expect(p.latest()).toMatchObject({ lap: 0, meter: { beat: 4 } })
    p.advance(4.055)
    expect(p.latest()).toMatchObject({ lap: 1, position: 0, meter: { beat: 1 } })
    p.advance(6.055)
    expect(p.finish).toHaveBeenCalledOnce()
    expect(p.latest()).toMatchObject({ lap: 1, meter: { beat: 4 } })
    expect(p.onsets().filter((t) => t >= 4055)).toEqual([4055, 4555, 5055, 5555])
  })
  it('后半拍开练，倒数与预备声同步，示范在最后一响和正式正拍之间进入', async () => {
    const m = meter(4)
    const schedule = vi.fn<DemoVoice['schedule']>()
    const lead = leadLength(m, 0.5, 'bar')
    const p = setup({
      meter: m,
      position: 0.5,
      lead,
      rhythm: { ...readRhythm(null), demoEnabled: true },
      load: async () => ({ schedule }),
    })
    await p.player.start()
    for (let i = 0; i < 4; i++) {
      p.advance(0.055 + i * 0.5)
      expect(p.latest()).toMatchObject({ lead: 4 - i, position: 0.5, meter: { beat: i + 1 } })
    }
    p.advance(1.804)
    expect(p.latest()?.lead).toBe(1)
    p.advance(1.805)
    expect(p.latest()).toMatchObject({ lead: 0, meter: { beat: 1 } })
    const [begin, , origin, period] = schedule.mock.calls[0]
    expect(origin + begin * period).toBeCloseTo(1.805)
    p.advance(2.055)
    expect(p.latest()).toMatchObject({ lead: 0, meter: { beat: 2 } })
    expect(p.onsets()).toEqual([55, 555, 1055, 1555, 2055])
    p.player.stop()
  })
  it('两拍预备后从三连音第二个音进入，不重复打细分拍', async () => {
    const m = meter(4)
    const position = 1 / 3
    const lead = leadLength(m, position, 'two')
    const p = setup({ meter: m, position, lead, rhythm: { ...readRhythm(null), division: 3 } })
    await p.player.start()
    expect(p.latest()?.lead).toBe(2)
    p.advance(0.555)
    expect(p.latest()?.lead).toBe(1)
    p.advance(0.73)
    expect(p.latest()?.lead).toBe(0)
    p.advance(1.075)
    expect(p.onsets().slice(0, 7)).toEqual([55, 222, 388, 555, 722, 888, 1055])
    p.player.stop()
  })
  it('6/8 一小节预备与首小节连续，强拍、次强拍和细分有不同力度', async () => {
    const p = setup({ meter: meter(6, 0.5), lead: 3, rhythm: { ...readRhythm(null), division: 2 } })
    await p.player.start()
    expect(p.latest()).toMatchObject({ lead: 6, position: 0 })
    p.advance(1.6)
    expect(p.latest()?.position).toBeCloseTo(0.09)
    p.advance(3.2)
    const pulses = p.onsets()
    expect(pulses).toHaveLength(24)
    expect(pulses).toEqual(pulses.map((_, i) => pulses[0] + 125 * i))
    const levels = p.events.map((e) => e.level.gain.value)
    expect(levels.slice(0, 12)).toEqual(levels.slice(12))
    expect(levels[0]).toBeGreaterThan(levels[6])
    expect(levels[6]).toBeGreaterThan(levels[2])
    expect(levels[2]).toBeGreaterThan(levels[1])
    expect(p.finish).toHaveBeenCalledOnce()
    expect(p.error).not.toHaveBeenCalled()
    expect(p.ctx.close).toHaveBeenCalledOnce()
    expect(p.frames.size).toBe(0)
  })
  it('单小节循环连续两响两静，静默时光标照常前进', async () => {
    const p = setup({ loop: true, rhythm: { ...readRhythm(null), mode: 'challenge' } })
    await p.player.start()
    p.advance(2.2)
    expect(p.latest()).toMatchObject({ lap: 2, silent: true, meter: { bar: 2 } })
    expect(p.latest()!.position).toBeGreaterThan(0)
    p.advance(3.2)
    expect(p.latest()).toMatchObject({ lap: 3, silent: true })
    p.advance(4.2)
    expect(p.latest()).toMatchObject({ lap: 4, silent: false })
    const first = p.onsets()[0]
    expect(p.onsets().map((t) => t - first)).toEqual([0, 500, 1000, 1500, 4000])
    p.player.stop()
    expect(p.frames.size).toBe(0)
    expect(p.finish).not.toHaveBeenCalled()
  })
  it('中途定位开练时，从所选位置开始响两小节，再静两小节', async () => {
    const score = scoreMeter(
      Array.from({ length: 6 }, (_, i) => ({
        bar: String(i + 1),
        start: i,
        length: 1,
        beats: 1,
        unit: 1,
        offset: 0,
        midi: null,
        name: '休止',
        tieIn: false,
        tieOut: false,
        slur: '',
      })),
      0,
      5,
    )
    const p = setup({
      meter: score,
      position: 2,
      firstBar: 2,
      loop: true,
      rhythm: { ...readRhythm(null), mode: 'challenge' },
    })
    await p.player.start()
    p.advance(1.3)
    expect(p.latest()?.silent).toBe(true)
    p.advance(2.3)
    expect(p.latest()?.silent).toBe(false)
    const first = p.onsets()[0]
    expect(p.onsets().map((t) => t - first)).toEqual([0, 500, 2000])
    p.player.stop()
  })
  it('变速保留拍位，示范与节拍共享起点，音量可分别调整', async () => {
    const schedule = vi.fn<DemoVoice['schedule']>()
    const rhythm = { ...readRhythm(null), demoEnabled: true, volume: 30, demoVolume: 80 }
    const p = setup({ load: async () => ({ schedule }), rhythm })
    await p.player.start()
    const [clicks, notes] = p.buses()
    const origin = p.events[0].time
    expect(schedule.mock.calls[0][2]).toBeCloseTo(origin)
    expect(schedule.mock.calls[0][4]).toBe(notes)
    expect(p.events[0].level.output).toBe(clicks)
    expect(clicks.gain.value).toBeCloseTo(0.3)
    expect(notes.gain.value).toBeCloseTo(0.8)
    p.player.update(120, false, { ...rhythm, audible: false, demoVolume: 25 })
    expect(clicks.gain.value).toBe(0)
    expect(notes.gain.value).toBeCloseTo(0.25)
    const change = origin + 0.25
    p.advance(change)
    expect(p.latest()?.position).toBeCloseTo(0.5)
    schedule.mockClear()
    p.player.update(60, false, rhythm)
    expect(clicks.disconnected && notes.disconnected).toBe(true)
    p.tick(change)
    expect(p.latest()?.position).toBeCloseTo(0.5)
    const [from, , base, period, , resume] = schedule.mock.calls[0]
    expect(from).toBeCloseTo(0.5)
    expect(base + from * period).toBeCloseTo(change)
    expect(period).toBe(1)
    expect(resume).toBe(true)
    p.advance(change + 0.5)
    expect(p.events[1].time).toBeCloseTo(change + 0.5)
    p.advance(change + 1.6)
    expect(p.finish).toHaveBeenCalledOnce()
  })
  it('在单遍终点与末帧之间调整速度不会多播一轮', async () => {
    const p = setup()
    await p.player.start()
    const end = p.events[0].time + 1
    p.advance(end - 0.01)
    p.time(end + 0.001)
    p.player.update(80, false, readRhythm(null))
    p.tick(end + 0.016)
    expect(p.finish).toHaveBeenCalledOnce()
    expect(p.events).toHaveLength(2)
    expect(p.frames.size).toBe(0)
  })
  it('取消尚未加载完的示范后，迟到的结果不再启动调度', async () => {
    let resolve!: (v: DemoVoice) => void
    let alive!: () => boolean
    const schedule = vi.fn<DemoVoice['schedule']>()
    const p = setup({
      rhythm: { ...readRhythm(null), demoEnabled: true },
      load: (_ctx, live) => {
        alive = live
        return new Promise<DemoVoice>((done) => {
          resolve = done
        })
      },
    })
    const pending = p.player.start()
    await Promise.resolve()
    expect(alive()).toBe(true)
    p.player.stop()
    expect(alive()).toBe(false)
    resolve({ schedule })
    await pending
    expect(schedule).not.toHaveBeenCalled()
    expect(p.events).toHaveLength(0)
    expect(p.frames.size).toBe(0)
    expect(p.error).not.toHaveBeenCalled()
    expect(p.ctx.close).toHaveBeenCalledOnce()
  })
  it('耳机评分用已启动的采集时钟，保留第一声且结束不关闭麦克风的上下文', async () => {
    const p = setup({ originMs: 1080, lead: 2 }, true)
    p.ctx.resume.mockImplementationOnce(async () => p.time(0.125))
    await p.player.start()
    expect(p.ctx.resume).not.toHaveBeenCalled()
    expect(p.onsets()).toEqual([80])
    p.advance(2.1)
    expect(p.onsets()).toEqual([80, 580, 1080, 1580])
    expect(p.finish).toHaveBeenCalledOnce()
    expect(p.ctx.close).not.toHaveBeenCalled()
    expect(p.buses()[0].disconnected).toBe(true)
  })
  it('评分显式使用传入的单调时间，静音不启用音频输出', async () => {
    const p = setup({ originMs: 1000, lead: 2, rhythm: { ...readRhythm(null), audible: false } })
    await p.player.start()
    expect(p.ctx.resume).not.toHaveBeenCalled()
    p.advance(1.25)
    expect(p.latest()?.position).toBeCloseTo(0.5)
    expect(p.events).toHaveLength(0)
    p.advance(2)
    expect(p.finish).toHaveBeenCalledOnce()
  })
  it('长时间断帧停止并清理资源，不集中补打漏掉的拍点', async () => {
    const p = setup({ loop: true })
    await p.player.start()
    p.tick(3)
    p.player.stop()
    expect(p.events).toHaveLength(1)
    expect(p.error).toHaveBeenCalledOnce()
    expect(p.ctx.close).toHaveBeenCalledOnce()
    expect(p.frames.size).toBe(0)
  })
})
