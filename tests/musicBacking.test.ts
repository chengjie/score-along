import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { backingBlocks } from '../src/learning/musicBacking'
import { backingWave, MusicPlayback } from '../src/learning/musicPlayback'

const rate = 44100
class Samples {
  readonly numberOfChannels: number
  readonly sampleRate: number
  readonly length: number
  readonly data: Float32Array[]
  constructor(options: AudioBufferOptions) {
    this.sampleRate = options.sampleRate
    this.length = options.length
    this.numberOfChannels = options.numberOfChannels ?? 1
    this.data = Array.from({ length: this.numberOfChannels }, () => new Float32Array(this.length))
  }
  get duration() {
    return this.length / this.sampleRate
  }
  getChannelData(i: number) {
    return this.data[i]
  }
}
const tone = (t: number) =>
  0.3 * Math.sin(2 * Math.PI * 440 * t) + 0.12 * Math.sin(2 * Math.PI * 5000 * t)
function audio(hz: number, length: number, channels = 1) {
  return new AudioBuffer({ length, sampleRate: hz, numberOfChannels: channels })
}

beforeEach(() => vi.stubGlobal('AudioBuffer', Samples))
afterEach(() => vi.unstubAllGlobals())

describe('伴奏试听', () => {
  it.each([16000, 22050])('按绝对时间减去 %i Hz 主唱，保留两侧乐器和原始数据', (hz) => {
    const song = audio(rate, rate + 1, 2)
    const lead = audio(hz, hz)
    for (let i = 0; i < hz; i++) lead.getChannelData(0)[i] = tone(i / hz)
    const instrument = (c: number, t: number) => 0.2 * Math.cos(2 * Math.PI * (c ? 271 : 172) * t)
    for (let c = 0; c < 2; c++)
      for (let i = 0; i < song.length; i++)
        song.getChannelData(c)[i] = tone(i / rate) + instrument(c, i / rate)
    const original = song.getChannelData(0).slice(),
      cached = lead.getChannelData(0).slice()
    const [{ block }] = backingBlocks(song, lead, 0, song.length)
    const [{ block: seek }] = backingBlocks(song, lead, 12347, song.length)
    expect(block.length).toBe(song.length)
    for (let c = 0; c < 2; c++) {
      const samples = block.getChannelData(c)
      let error = 0
      for (let i = 32; i < song.length - 32; i++)
        error = Math.max(error, Math.abs(samples[i] - instrument(c, i / rate)))
      expect(error).toBeLessThan(0.001)
      expect(seek.getChannelData(c).every((v, i) => v === samples[12347 + i])).toBe(true)
    }
    expect(original.every((v, i) => v === song.getChannelData(0)[i])).toBe(true)
    expect(cached.every((v, i) => v === lead.getChannelData(0)[i])).toBe(true)
  })

  it.each([16000, 22050])('在 %i Hz 缓存有双向串音时，同时降低人声和伴奏误差', (hz) => {
    const song = audio(rate, rate, 2)
    const lead = audio(hz, hz)
    const vocal = (t: number) =>
      0.19 * Math.sin(2 * Math.PI * 440 * t) + 0.065 * Math.cos(2 * Math.PI * 880 * t)
    const keys = (t: number) =>
      0.1 * Math.cos(2 * Math.PI * 230 * t) + 0.06 * Math.sin(2 * Math.PI * 355 * t)
    const side = (t: number) => 0.08 * Math.sin(2 * Math.PI * 620 * t)
    const estimate = (t: number) => 0.8 * vocal(t) + 0.1 * keys(t)
    for (let i = 0; i < hz; i++) lead.getChannelData(0)[i] = estimate(i / hz)
    for (let i = 0; i < song.length; i++) {
      const t = i / rate
      song.getChannelData(0)[i] = vocal(t) + keys(t) + side(t)
      song.getChannelData(1)[i] = vocal(t) + keys(t) - side(t)
    }
    for (const stem of ['voice', 'backing'] as const) {
      const [{ block }] = backingBlocks(song, lead, 0, song.length, stem)
      const [{ block: seek }] = backingBlocks(song, lead, 12347, 28901, stem)
      expect(block.sampleRate).toBe(rate)
      expect(block.numberOfChannels).toBe(stem === 'voice' ? 1 : 2)
      const samples = block.getChannelData(0)
      expect(seek.getChannelData(0).every((v, i) => v === samples[12347 + i])).toBe(true)
      let initial = 0
      let corrected = 0
      for (let i = 5000; i < rate - 5000; i++) {
        const t = i / rate
        initial += (estimate(t) - vocal(t)) ** 2
        corrected += (samples[i] - (stem === 'voice' ? vocal(t) : keys(t) + side(t))) ** 2
      }
      expect(corrected).toBeLessThan(initial / 4)
    }
  })

  it('人声缓存静音时保留原伴奏，不凭原曲补出人声', () => {
    const song = audio(rate, rate)
    const lead = audio(16000, 16000)
    for (let i = 0; i < rate; i++) song.getChannelData(0)[i] = tone(i / rate)
    const [{ block: voice }] = backingBlocks(song, lead, 0, rate, 'voice')
    const [{ block: backing }] = backingBlocks(song, lead, 0, rate)
    expect(voice.getChannelData(0).every((v) => v === 0)).toBe(true)
    expect(backing.getChannelData(0).every((v, i) => v === song.getChannelData(0)[i])).toBe(true)
  })

  it.each(['和声', '反射音'])('主唱停止前后压低%s，跨块定位一致并保留低音和左右声道差', (kind) => {
    const song = audio(rate, rate * 5, 2)
    const lead = audio(16000, 16000 * 5)
    const sin = (x: number) => Math.sin(2 * Math.PI * x)
    const singer = (t: number, f = 238) => {
      const gain = Math.max(0, Math.min(1, (t - 3.3) * 40, (4.36 - t) * 40))
      const p = t * f + 0.38 * sin(5.2 * t)
      return (
        gain *
        (0.17 * sin(p) + 0.11 * sin(2 * p) + 0.07 * sin(3 * p) + 0.05 * sin(4 * p) + 0.03 * sin(7 * p))
      )
    }
    const bass = (t: number) => 0.075 * sin(92 * t)
    const support = (t: number) =>
      kind === '和声'
        ? 0.48 * singer(t - 0.04, 300)
        : 0.31 * singer(t - 0.088) + 0.24 * singer(t - 0.143) + 0.18 * singer(t - 0.19)
    const left = song.getChannelData(0),
      right = song.getChannelData(1)
    for (let i = 0; i < lead.length; i++) lead.getChannelData(0)[i] = singer(i / lead.sampleRate)
    for (let i = 0; i < song.length; i++) {
      const t = i / rate
      const mid = bass(t) + singer(t) + support(t)
      left[i] = mid + 0.04 * sin(380 * t)
      right[i] = mid - 0.04 * sin(380 * t)
    }
    const start = 4 * rate - 2000,
      end = Math.round(4.8 * rate)
    const [{ block: seek }] = backingBlocks(song, lead, start, end)
    const output = Array.from(backingBlocks(song, lead, 0, song.length))
    let before = 0,
      after = 0,
      sideError = 0,
      bassGain = 0,
      bassPower = 0
    for (let i = start; i < end; i++) {
      const { block, start: offset } = output[Number(i >= rate * 4)]
      const l = block.getChannelData(0)[i - offset],
        r = block.getChannelData(1)[i - offset]
      if (l !== seek.getChannelData(0)[i - start] || r !== seek.getChannelData(1)[i - start])
        throw Error('seek mismatch')
      const t = i / rate,
        mid = (l + r) / 2
      sideError = Math.max(sideError, Math.abs(l - r - (left[i] - right[i])))
      bassGain += mid * bass(t)
      bassPower += bass(t) ** 2
      // Measure the room only after the dry lead has stopped.
      if (kind === '和声' || t > 4.41) {
        before += support(t) ** 2
        after += (mid - bass(t)) ** 2
      }
    }
    expect(after / before).toBeLessThan(0.85)
    expect(sideError).toBeLessThan(1e-6)
    expect(Math.abs(bassGain / bassPower - 1)).toBeLessThan(0.02)
  })

  it('轻声低于伴奏时保留独立音高和尾音，衰减串入的乐器声', () => {
    const song = audio(rate, rate)
    const lead = audio(16000, 16000)
    const soft = (t: number) => 0.015 * (1 - t) * Math.sin(2 * Math.PI * 630 * t)
    const piano = (t: number) => 0.26 * Math.cos(2 * Math.PI * 262 * t)
    for (let i = 0; i < rate; i++) song.getChannelData(0)[i] = soft(i / rate) + piano(i / rate)
    for (let i = 0; i < lead.length; i++) {
      const t = i / lead.sampleRate
      lead.getChannelData(0)[i] = soft(t) + 0.04 * piano(t)
    }
    const [{ block }] = backingBlocks(song, lead, 0, rate, 'voice')
    for (const from of [0.1, 0.7]) {
      let power = 0,
        projection = 0,
        error = 0
      for (let i = Math.round(rate * from); i < Math.round(rate * (from + 0.2)); i++) {
        const desired = soft(i / rate)
        const actual = block.getChannelData(0)[i]
        power += desired ** 2
        projection += actual * desired
        error += (desired - actual) ** 2
      }
      expect(projection / power).toBeGreaterThan(0.9)
      expect(projection / power).toBeLessThan(1.1)
      expect(error).toBeLessThan(power)
    }
  })

  it('单侧接近满幅时限制共同减量，保持声道差且不削掉其他居中乐器', () => {
    const song = audio(rate, 2, 2)
    const lead = audio(rate, 2)
    song.getChannelData(0).set([0.95, 0.75])
    song.getChannelData(1).set([0.35, 0.75])
    lead.getChannelData(0).set([-0.2, 0])
    const [{ block }] = backingBlocks(song, lead, 0, 2)
    expect(block.getChannelData(0)[0]).toBe(1)
    expect(block.getChannelData(1)[0]).toBeCloseTo(0.4)
    expect(block.getChannelData(0)[1]).toBe(0.75)
    expect(block.getChannelData(1)[1]).toBe(0.75)
  })

  it('慢放和原速取相同范围，跨块连续，限幅后保留末帧', async () => {
    const song = audio(rate, rate * 4 + 15)
    const lead = audio(22050, Math.ceil(song.length / 2))
    song.getChannelData(0).fill(0.625)
    lead.getChannelData(0).fill(0.25)
    song.getChannelData(0)[song.length - 1] = -0.95
    const parts = [...backingBlocks(song, lead, 2, song.length)]
    expect(parts.map(({ start, block }) => [start, block.length])).toEqual([
      [2, rate * 4],
      [2 + rate * 4, 13],
    ])
    const wav = new DataView((await backingWave(song, lead, 2, song.length, () => true))!)
    expect(wav.getUint16(22, true)).toBe(1)
    expect(wav.getUint32(40, true)).toBe((song.length - 2) * 2)
    for (const { start, block } of parts) {
      expect(
        block
          .getChannelData(0)
          .every((s, i) => wav.getInt16(44 + (start - 2 + i) * 2, true) === Math.round(s * 32767)),
      ).toBe(true)
    }
    expect(wav.getInt16(wav.byteLength - 2, true)).toBe(-32767)
    expect(await backingWave(song, lead, 0, song.length, () => false)).toBeUndefined()
  })

  it('长曲预排两块，结束后无缝续排，切换声源取消未播块', async () => {
    class Node {
      buffer?: AudioBuffer
      onended?: () => void
      connect() {}
      disconnect() {}
      start = vi.fn()
      stop = vi.fn()
    }
    const nodes: Node[] = []
    vi.stubGlobal(
      'AudioContext',
      class {
        currentTime = 10
        state = 'running'
        createBufferSource() {
          const node = new Node()
          nodes.push(node)
          return node
        }
        async close() {}
      },
    )
    vi.stubGlobal('requestAnimationFrame', () => 1)
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const buffer = audio(rate, rate * 10)
    const lead = audio(16000, 16000 * 10)
    buffer.getChannelData(0).fill(0.5)
    lead.getChannelData(0).fill(0.25)
    const player = new MusicPlayback()
    const options = {
      melody: { notes: [], timing: { downbeat: 0, bpm: 120, meter: '4/4' as const, fifths: 0 } },
      a4: 440,
      start: 0.5,
      end: 10,
      buffer,
      finish: vi.fn(),
      failure: vi.fn(),
      move: vi.fn(),
    }
    await player.start({ ...options, subtract: lead })
    expect(nodes).toHaveLength(2)
    expect(nodes[0].buffer!.getChannelData(0)[0]).toBeCloseTo(0.25)
    nodes[0].onended!()
    expect(nodes.map((n) => n.start.mock.calls[0][0])).toEqual([10, 14, 18])
    await player.start(options)
    expect(nodes[1].stop).toHaveBeenCalledOnce()
    expect(nodes[2].stop).toHaveBeenCalledOnce()
    expect(nodes[3].buffer).toBe(buffer)
    expect(options.finish).not.toHaveBeenCalled()
    expect(options.failure).not.toHaveBeenCalled()
    player.close()
  })
})
