import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PhraseRecorder } from '../src/learning/phraseRecorder'
import { makeSteps } from '../src/learning/phrasing'
import { scoreMeter } from '../src/learning/scoreMeter'
import { readRhythm, ScorePlayer, type PlayerFrame } from '../src/learning/scorePlayback'
import { limit, rate, tapInput } from '../src/learning/tape'

// Keep the player, timeline and PCM conversion real. There is no physical input or output.
vi.mock(import('../src/learning/tape'), async (original) => ({
  ...(await original()),
  tapInput: vi.fn(),
}))
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('localStorage', { getItem: () => null })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

type Options = ConstructorParameters<typeof ScorePlayer>[0]
function setup(options: Partial<Options> = {}) {
  const track = {
    readyState: 'live',
    muted: false,
    onunmute: null as null | (() => void),
    getSettings: () => ({ deviceId: 'mic' }),
    onended: null as null | (() => void),
    onmute: null as null | (() => void),
    stop: vi.fn(),
  }
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] }
  const getUserMedia = vi.fn(async (_options: MediaStreamConstraints) => stream)
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  const ctx = {
    currentTime: 0,
    sampleRate: 48000,
    state: 'running',
    resume: async () => {},
    close: vi.fn(async () => {
      ctx.state = 'closed'
    }),
    createGain: () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }),
  }
  vi.stubGlobal(
    'AudioContext',
    class {
      constructor() {
        return ctx
      }
    },
  )
  let frame: () => void
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
    frame = callback
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  function advance(until: number) {
    while (ctx.currentTime < until) {
      ctx.currentTime = Math.min(until, ctx.currentTime + 0.25)
      frame()
    }
  }
  const detach = vi.fn()
  const tap = vi.mocked(tapInput).mockReset().mockResolvedValue(detach)
  const recorder = options.recorder ?? new PhraseRecorder('mic')
  const move = vi.fn<(frame: PlayerFrame) => void>(),
    finish = vi.fn(),
    error = vi.fn()
  const player = new ScorePlayer(
    {
      meter: scoreMeter(makeSteps([[null, 2]], 2), 0, 0),
      bpm: 120,
      lap: 0,
      position: 0,
      lead: 0,
      loop: false,
      rhythm: { ...readRhythm(null), audible: false },
      recorder,
      ...options,
    },
    { move, finish, error },
  )
  function feed(at: number, seconds: number, value: number) {
    tap.mock.calls.at(-1)![2](new Float32Array(Math.round(seconds * ctx.sampleRate)).fill(value), at)
  }
  return {
    player,
    recorder,
    ctx,
    move,
    error,
    finish,
    getUserMedia,
    stream,
    track,
    detach,
    tap,
    feed,
    advance,
  }
}

describe('分句慢练录音的授权与回收', () => {
  it('等待授权时取消，迟到的轨道全部释放，不开始预备拍', async () => {
    const p = setup({ lead: 2 })
    const other = { ...p.track, stop: vi.fn() }
    p.stream.getTracks = () => [p.track, other]
    let grant!: (stream: typeof p.stream) => void
    p.getUserMedia.mockReturnValue(
      new Promise((resolve) => {
        grant = resolve
      }),
    )
    const opening = p.player.start()
    await Promise.resolve()
    expect(p.getUserMedia).toHaveBeenCalledExactlyOnceWith({
      audio: {
        deviceId: { exact: 'mic' },
        noiseSuppression: false,
        autoGainControl: false,
        echoCancellation: false,
      },
    })
    p.player.stop()
    grant(p.stream)
    await opening
    expect(p.track.stop).toHaveBeenCalledOnce()
    expect(other.stop).toHaveBeenCalledOnce()
    expect(p.tap).not.toHaveBeenCalled()
    expect(p.move).not.toHaveBeenCalled()
    expect(p.error).not.toHaveBeenCalled()
    expect(p.ctx.close).toHaveBeenCalledOnce()
  })

  it('授权拒绝时关闭时钟且没有录音', async () => {
    const p = setup()
    p.getUserMedia.mockRejectedValue(new DOMException('blocked', 'NotAllowedError'))
    await p.player.start()
    expect(p.error).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/权限|授权/))
    expect(p.ctx.close).toHaveBeenCalledOnce()
    expect(p.move).not.toHaveBeenCalled()
    expect(p.recorder.audio).toBeUndefined()
  })

  it('授权后仍在连接时取消，迟到的采集节点也会拆除', async () => {
    const p = setup()
    let ready!: (detach: () => void) => void
    p.tap.mockReturnValue(
      new Promise((resolve) => {
        ready = resolve
      }),
    )
    const opening = p.player.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(p.tap).toHaveBeenCalledOnce()
    p.player.stop()
    ready(p.detach)
    await opening
    expect(p.detach).toHaveBeenCalledOnce()
    expect(p.track.stop).toHaveBeenCalledOnce()
    expect(p.move).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('授权时麦克风已经静音，不启动录音和时钟', async () => {
    const p = setup()
    p.track.muted = true
    const opening = p.player.start()
    await vi.advanceTimersByTimeAsync(1900)
    await opening
    expect(p.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('静音'))
    expect(p.tap).not.toHaveBeenCalled()
    expect(p.track.stop).toHaveBeenCalledOnce()
  })

  it.each([true, false])('设备预热不占用起拍时间，取消也能立即释放 (%s)', async (cancel) => {
    const p = setup()
    p.track.muted = true
    const opening = p.player.start()
    await vi.advanceTimersByTimeAsync(400)
    expect(p.tap).not.toHaveBeenCalled()
    if (cancel) p.player.stop()
    else {
      p.track.muted = false
      p.track.onunmute!()
    }
    await opening
    expect(p.tap).toHaveBeenCalledTimes(cancel ? 0 : 1)
    expect(p.error).not.toHaveBeenCalled()
    p.player.stop()
    expect(p.track.onunmute).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['断开', '静音', '时间跳变', '丢帧', '超时'])(
    '出现%s时仅收口一次，迟到数据不改变可用片段',
    async (reason) => {
      const p = setup()
      await p.player.start()
      const ended = p.track.onended!
      p.feed(0.055, 0.1, 1)
      expect(p.recorder.audio).toBeUndefined()
      p.feed(0.155, 0.3, 1)
      const clip = p.recorder.audio!.slice()
      if (reason === '断开') ended()
      if (reason === '静音') p.track.onmute!()
      if (reason === '时间跳变') p.feed(0.8, 0.2, -1)
      if (reason === '丢帧') p.tap.mock.calls[0][3]!()
      if (reason === '超时') vi.advanceTimersByTime(2100)
      expect(p.error).toHaveBeenCalledOnce()
      ended()
      p.feed(0.455, 0.2, -1)
      p.player.stop()
      expect(p.recorder.audio).toEqual(clip)
      expect(p.error).toHaveBeenCalledOnce()
      expect(p.finish).not.toHaveBeenCalled()
      expect(p.detach).toHaveBeenCalledOnce()
      expect(p.track.stop).toHaveBeenCalledOnce()
      expect(p.ctx.close).toHaveBeenCalledOnce()
      expect(vi.getTimerCount()).toBe(0)
    },
  )
})

describe('跟练中独立控制录音', () => {
  it('中途开录、暂停和续录只拼接已录部分，节拍与遍数继续推进', async () => {
    const p = setup({ recorder: undefined, loop: true, repeatCount: 2 })
    const failed = vi.fn()
    await p.player.start()
    p.advance(0.25)
    expect(p.getUserMedia).not.toHaveBeenCalled()
    const connecting = p.player.startRecording(p.recorder, failed)
    p.advance(0.5)
    expect(await connecting).toBe(true)
    const stale = p.tap.mock.calls[0][2]
    p.feed(0.5, 0.5, 1)
    p.advance(1)
    p.player.pauseRecording()
    expect(p.track.stop).toHaveBeenCalledOnce()
    expect(p.ctx.close).not.toHaveBeenCalled()
    p.advance(1.555)
    expect(p.move.mock.calls.at(-1)![0].lap).toBe(1)
    expect(p.recorder.elapsed).toBeCloseTo(0.5)
    expect(await p.player.startRecording(p.recorder, failed)).toBe(true)
    stale(new Float32Array(2048), 1)
    // The resumed input block overlaps the pause. Its prefix must not overwrite the first half.
    p.feed(1.505, 0.55, -1)
    p.advance(2.2)
    const audio = p.recorder.audio!
    expect(audio).toHaveLength(rate)
    expect(audio.subarray(0, rate / 2).every((s) => s === 32767)).toBe(true)
    expect(audio.subarray(rate / 2).every((s) => s === -32767)).toBe(true)
    expect(p.finish).toHaveBeenCalledOnce()
    expect(failed).not.toHaveBeenCalled()
    expect(p.error).not.toHaveBeenCalled()
  })

  it('中途开录后暂停整个跟练，换上下文仍从已录末尾续写', async () => {
    const p = setup({ recorder: undefined, loop: true, repeatCount: 2 })
    await p.player.start()
    p.advance(0.5)
    await p.player.startRecording(p.recorder, vi.fn())
    p.feed(0.5, 0.5, 1)
    p.advance(1)
    const { position, lap } = p.move.mock.calls.at(-1)![0]
    p.player.stop()
    const q = setup({ recorder: p.recorder, position, lap, loop: true, repeatCount: 2 })
    await q.player.start()
    q.feed(0.055, 0.5, -1)
    q.advance(0.555)
    q.player.stop()
    expect(q.recorder.elapsed).toBeCloseTo(1)
    expect(q.recorder.audio![rate / 2 - 1]).toBe(32767)
    expect(q.recorder.audio![rate / 2]).toBe(-32767)
  })

  it.each(['取消录音', '跟练结束'])('中途等待授权时%s，释放迟到的输入', async (reason) => {
    const p = setup({ recorder: undefined })
    const failed = vi.fn()
    await p.player.start()
    p.advance(0.25)
    let grant!: (stream: typeof p.stream) => void
    p.getUserMedia.mockReturnValueOnce(
      new Promise((resolve) => {
        grant = resolve
      }),
    )
    const connecting = p.player.startRecording(p.recorder, failed)
    await Promise.resolve()
    if (reason === '取消录音') p.player.pauseRecording()
    else p.advance(1.3)
    grant(p.stream)
    expect(await connecting).toBe(false)
    expect(p.track.stop).toHaveBeenCalledOnce()
    expect(p.tap).not.toHaveBeenCalled()
    expect(failed).not.toHaveBeenCalled()
    expect(p.error).not.toHaveBeenCalled()
    p.advance(1.3)
    expect(p.finish).toHaveBeenCalledOnce()
  })

  it('中途拒绝授权只提示录音错误，继续跟练并可再次开录', async () => {
    const p = setup({ recorder: undefined })
    const failed = vi.fn()
    await p.player.start()
    p.advance(0.25)
    const before = p.move.mock.calls.at(-1)![0].position
    p.getUserMedia.mockRejectedValueOnce(new DOMException('blocked', 'NotAllowedError'))
    expect(await p.player.startRecording(p.recorder, failed)).toBe(false)
    expect(failed).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/权限|授权/))
    p.advance(0.5)
    expect(p.move.mock.calls.at(-1)![0].position - before).toBeCloseTo(0.5)
    p.advance(0.555)
    expect(await p.player.startRecording(p.recorder, failed)).toBe(true)
    p.feed(0.555, 0.5, 1)
    p.advance(1.3)
    expect(p.recorder.elapsed).toBeCloseTo(0.5)
    expect(p.finish).toHaveBeenCalledOnce()
    expect(p.error).not.toHaveBeenCalled()
  })

  it('跟练接近十分钟才开录，限时只计入实际录制的部分', async () => {
    const p = setup({ recorder: undefined, loop: true, lap: limit - 1, position: 1 })
    await p.player.start()
    p.advance(0.25)
    expect(await p.player.startRecording(p.recorder, vi.fn())).toBe(true)
    p.feed(0.25, 0.5, 1)
    p.advance(0.75)
    expect(p.finish).not.toHaveBeenCalled()
    expect(p.recorder.audio).toHaveLength(rate / 2)
    p.player.stop()
  })
})

describe('跟练时钟与录音对齐', () => {
  it('示范音中途开关不重连麦克风，也不改变录音的起止和采样位置', async () => {
    const off = { ...readRhythm(null), audible: false }
    const schedule = vi.fn()
    const p = setup({ rhythm: off, load: async () => ({ schedule }) })
    await p.player.start()
    p.feed(0.055, 0.25, 1)
    p.advance(0.305)
    p.player.update(120, false, { ...off, demoEnabled: true })
    await vi.advanceTimersByTimeAsync(0)
    p.feed(0.305, 0.5, -1)
    p.advance(0.805)
    expect(schedule).toHaveBeenCalled()
    p.player.update(120, false, off)
    p.feed(0.805, 0.25, 1)
    p.advance(1.06)
    expect(p.finish).toHaveBeenCalledOnce()
    expect(p.getUserMedia).toHaveBeenCalledOnce()
    expect(p.track.stop).toHaveBeenCalledOnce()
    const audio = p.recorder.audio!
    expect(audio).toHaveLength(rate)
    const first = Math.ceil(rate / 4),
      last = Math.ceil((3 * rate) / 4)
    expect(audio.subarray(0, first).every((s) => s === 32767)).toBe(true)
    expect(audio.subarray(first, last).every((s) => s === -32767)).toBe(true)
    expect(audio.subarray(last).every((s) => s === 32767)).toBe(true)
  })

  it('句中减速时按实际采样接续，变速前尚未送达的声音仍写回原位', async () => {
    const p = setup()
    await p.player.start()
    p.feed(0.055, 0.4, 1)
    p.advance(0.555)
    p.player.update(60, false, readRhythm(null))
    p.feed(0.455, 0.1, 1)
    p.feed(0.555, 1, -1)
    p.advance(1.8)
    expect(p.finish).toHaveBeenCalledOnce()
    const audio = p.recorder.audio!
    expect(audio).toHaveLength(rate * 1.5)
    expect(audio.subarray(0, rate / 2).every((s) => s === 32767)).toBe(true)
    expect(audio.subarray(rate / 2).every((s) => s === -32767)).toBe(true)
  })

  it('尾包投递晚于画面终点时等待真实采样，收到后才完成', async () => {
    const p = setup()
    await p.player.start()
    p.feed(0.055, 0.9, 1)
    p.ctx.currentTime = 1.35
    p.advance(1.4)
    p.player.update(90, true, readRhythm(null))
    expect(p.finish).not.toHaveBeenCalled()
    expect(p.track.stop).not.toHaveBeenCalled()
    p.feed(0.955, 0.1, -1)
    p.advance(1.5)
    expect(p.finish).toHaveBeenCalledOnce()
    expect(p.recorder.audio).toHaveLength(rate)
    expect(p.recorder.audio!.at(-1)).toBe(-32767)
    expect(p.error).not.toHaveBeenCalled()
  })

  it('采样在最后半秒停发时只保留中断前的录音，不按完整练习结束', async () => {
    const p = setup()
    await p.player.start()
    p.feed(0.055, 0.5, 1)
    p.advance(3)
    expect(p.finish).not.toHaveBeenCalled()
    expect(p.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('末尾'))
    expect(p.recorder.audio).toHaveLength(rate / 2)
    expect(p.track.stop).toHaveBeenCalledOnce()
  })

  it('开头确实漏录时不把整段空白作为已录时长', async () => {
    const p = setup()
    await p.player.start()
    p.feed(0.135, 0.5, 1)
    expect(p.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('中断'))
    expect(p.recorder.audio).toBeUndefined()
    expect(p.track.stop).toHaveBeenCalledOnce()
  })

  it('连接完成后才起拍，排除预备和设备延迟，收齐尾帧并裁掉多余样本', async () => {
    vi.stubGlobal('localStorage', { getItem: () => '100' })
    const p = setup({ lead: 2 })
    const opening = p.player.start()
    await Promise.resolve()
    p.ctx.currentTime = 3
    expect(p.move).not.toHaveBeenCalled()
    await opening
    expect(p.move.mock.calls[0][0]).toMatchObject({ lead: 2, position: 0 })
    // 3s permission delay, 55ms scheduling margin, 1s lead, 100ms calibrated latency.
    const outside = p.tap.mock.calls[0][4]!
    expect(outside(3.2, 4.1)).toBe(true)
    expect(outside(4.1, 4.2)).toBe(false)
    p.feed(3.2, 0.1, -1)
    p.feed(3.955, 0.2, -1)
    p.feed(4.155, 0.9, 1)
    p.advance(5.2)
    expect(p.finish).not.toHaveBeenCalled()
    expect(p.track.stop).not.toHaveBeenCalled()
    p.feed(5.055, 0.15, -1)
    p.advance(5.3)
    expect(p.recorder.audio).toHaveLength(rate)
    expect(p.recorder.audio![0]).toBe(32767)
    expect(p.recorder.audio!.at(-1)).toBe(-32767)
    expect(p.finish).toHaveBeenCalledOnce()
    expect(p.track.stop).toHaveBeenCalledOnce()
    expect(p.error).not.toHaveBeenCalled()
  })

  it('句中暂停后，跨过继续起点的输入块不能覆盖已有样本', async () => {
    const p = setup()
    await p.player.start()
    p.feed(0.055, 0.5, 1)
    p.advance(0.555)
    const { position } = p.move.mock.calls.at(-1)![0]
    p.player.stop()
    const q = setup({ recorder: p.recorder, position })
    await q.player.start()
    // The first 55ms are before the resumed beat, but the same block also
    // contains the first 45ms of the second half. Only the latter belong.
    q.feed(0, 0.1, -1)
    q.feed(0.1, 0.455, -1)
    q.advance(0.7)
    expect(q.finish).toHaveBeenCalledOnce()
    const audio = q.recorder.audio!
    expect(audio).toHaveLength(rate)
    expect(audio.subarray(0, rate / 2).every((s) => s === 32767)).toBe(true)
    expect(audio.subarray(rate / 2).every((s) => s === -32767)).toBe(true)
  })

  it('轮间暂停后换上下文继续，保留两遍和间隔，排除暂停时长和旧设备迟到数据', async () => {
    const loops = { loop: true, repeatCount: 2, restSeconds: 2 }
    const p = setup(loops)
    await p.player.start()
    p.feed(0.055, 1, 1)
    p.feed(1.055, 0.5, 0)
    p.advance(1.555)
    const { lap, position, restRemaining } = p.move.mock.calls.at(-1)![0]
    expect(restRemaining).toBeCloseTo(1.5)
    const stale = p.tap.mock.calls[0][2]
    p.player.stop()
    expect(p.track.stop).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(8000)
    const q = setup({ ...loops, recorder: p.recorder, lap, position, restRemaining })
    await q.player.start()
    stale(new Float32Array(2048).fill(1), 1.555)
    q.feed(0, 1.5, 0)
    q.feed(1.5, 1, -1)
    q.advance(2.7)
    expect(q.error).not.toHaveBeenCalled()
    expect(q.finish).toHaveBeenCalledOnce()
    const audio = q.recorder.audio!
    expect(audio).toHaveLength(rate * 4)
    expect(audio.subarray(0, rate).every((s) => s === 32767)).toBe(true)
    expect(audio.subarray(rate, rate * 3).every((s) => s === 0)).toBe(true)
    expect(audio.subarray(rate * 3).every((s) => s === -32767)).toBe(true)
  })

  it('不限循环也在十分钟边界截断最后输入块，并正常结束', async () => {
    // Resume half a second before the cap on a one-second exercise.
    const p = setup({ loop: true, repeatCount: 0, lap: limit - 1, position: 1 })
    await p.player.start()
    expect(p.recorder.limited).toBe(true)
    p.feed(0.055, 0.65, 1)
    p.advance(0.7)
    expect(p.recorder.audio).toHaveLength(limit * rate)
    expect(p.recorder.audio!.at(-1)).toBe(32767)
    expect(p.finish).toHaveBeenCalledOnce()
    expect(p.error).not.toHaveBeenCalled()
    expect(p.track.stop).toHaveBeenCalledOnce()
  })
})
