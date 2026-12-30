import { describe, expect, it } from 'vitest'
import { duration } from '../src/learning/notation'
import { scoreMeter } from '../src/learning/scoreMeter'
import {
  analyzeRhythm,
  estimateVocalKey,
  exactVocalSteps,
  quantizeVocalSteps,
  quantizedOffsetSeconds,
  vocalMeters,
  type VocalGrid,
  type VocalMeter,
} from '../src/learning/vocalRhythm'
import { vocalSteps } from '../src/learning/vocalImport'

const signal = new AbortController().signal
const grid: VocalGrid = { bpm: 120, downbeat: 0, meter: '4/4', fifths: 0 }
const note = (start: number, end: number, midi = 60) => ({ start, end, midi })
function source(data: Float32Array, rate = 22050, stereo = false) {
  const right = stereo ? data.map((x) => -x) : undefined
  return {
    length: data.length,
    duration: data.length / rate,
    sampleRate: rate,
    numberOfChannels: stereo ? 2 : 1,
    getChannelData: (i: number) => (i === 1 ? right : data),
  } as AudioBuffer
}

// Generated percussion impulses, with one accent pattern per bar. No playback.
function clicks(meter: VocalMeter, bpm: number, offset: number, bars = 6) {
  const rate = 22050
  const pattern = {
    '4/4': [1, 0.4, 0.55, 0.4],
    '3/4': [1, 0.45, 0.45],
    '2/4': [1, 0.45],
    '6/8': [1, 0.3, 0.3, 0.72, 0.3, 0.3],
  }[meter]
  const count = pattern.length * bars
  const period = (meter === '6/8' ? 30 : 60) / bpm
  const data = new Float32Array(Math.ceil(rate * (offset + count * period)))
  for (let i = 0; i < count; i++) {
    const start = Math.round((offset + i * period) * rate)
    for (let j = 0; j < 160; j++)
      data[start + j] = Math.sin(j * 0.35) * Math.exp(-j / 50) * pattern[i % pattern.length]
  }
  return source(data, rate, true)
}

// Deterministic synthetic drums. Positive accents use a low impulse and
// negative ones a bright transient. Slight timing jitter varies each hit.
function drums(bpm: number, offset: number, pattern: number[], bars: number, jitter = 0) {
  const rate = 8000
  const period = 60 / bpm / 2
  const count = pattern.length * bars
  const data = new Float32Array(Math.ceil(rate * (offset + count * period)))
  let seed = 808
  for (let i = 0; i < count; i++) {
    seed = (1664525 * seed + 1013904223) >>> 0
    const start = Math.round((offset + i * period + (seed / 2 ** 32 - 0.5) * jitter) * rate)
    const amplitude = pattern[i % pattern.length]
    const hz = amplitude > 0 ? 90 : 2600
    for (let j = 0; j < 400; j++)
      data[start + j] +=
        Math.abs(amplitude) * Math.sin((j * 2 * Math.PI * hz) / rate) * Math.exp(-j / 130)
  }
  return source(data, rate)
}

describe('半速与倍速候选', () => {
  it.each([0.4, 0.45, 0.5])('从零开始的四拍脉冲保留首个重音，弱拍响度 %s', async (weak) => {
    const rate = 22050
    const data = new Float32Array(8 * rate)
    for (let i = 0; i < 16; i++) data[(i * rate) / 2] = i % 4 ? weak : 1
    const result = await analyzeRhythm(source(data, rate), [note(0.51, 1.48, 69)], signal)
    expect(result).toMatchObject({ bpm: 120, meter: '4/4', downbeat: 0 })
    expect(result.confidence).toBeGreaterThan(0.9)
  })

  it.each([37.64, 81.423, 119.032, 157.677])(
    '切分重音和小幅拍点抖动下保持 %s BPM 和首拍位置',
    async (bpm) => {
      const offset = 0.364
      const audio = drums(bpm, offset, [1, 0.11, -0.35, 1, 0.83, 0.1, -0.32, 0.22], 80, 0.024)
      const result = await analyzeRhythm(audio, [], signal)
      expect(result.meter).toBe('4/4')
      expect(result.confidence).toBeGreaterThan(0.6)
      expect(result.meterConfidence).toBeGreaterThan(0.6)
      expect(Math.abs(result.downbeat - offset)).toBeLessThan(0.015)
      const drift = audio.duration * Math.abs(bpm / result.bpm - 1)
      expect(drift).toBeLessThan(0.015)
    },
  )
  it('弱八分音符细分不会把拍速翻倍，修改密集人声起音不改变伴奏拍点', async () => {
    const audio = drums(84.163, 0.23, [1, 0.2, 0.45, 0.2, 0.61, 0.2, 0.45, 0.2], 10)
    const dense = Array.from({ length: 120 }, (_, i) => note(i * 0.17, i * 0.17 + 0.1))
    const estimate = await analyzeRhythm(audio, [], signal)
    const corrected = await analyzeRhythm(audio, dense, signal)
    expect(estimate.bpm).toBeCloseTo(84.163, 1)
    expect(estimate.meter).toBe('4/4')
    expect(corrected).toMatchObject({
      bpm: estimate.bpm,
      downbeat: estimate.downbeat,
      meter: estimate.meter,
    })
  })
})

describe('离线拍点及调性估计', () => {
  it.each([
    ['4/4', 120, 0],
    ['3/4', 90, 0.17],
    ['2/4', 100, 0.84],
    ['6/8', 120, 0.37],
    ['4/4', 137, 0.61],
    ['6/8', 90, 0.13],
    ['4/4', 60, 0.2],
    ['3/4', 30, 0.37],
    ['4/4', 200, 0.23],
  ] as const)('原始反相立体声的 %s 拍、%s BPM、首强拍 %s 秒', async (meter, bpm, offset) => {
    const audio = clicks(meter, bpm, offset)
    const result = await analyzeRhythm(audio, [note(0.3, 0.42), note(1.91, 2.1)], signal)
    expect(result.meter).toBe(meter)
    expect(Math.abs(result.bpm - bpm)).toBeLessThan(0.25)
    expect(Math.abs(result.downbeat - offset)).toBeLessThan(0.02)
    expect(result.confidence).toBeGreaterThan(0.6)
    expect(result.meterConfidence).toBeGreaterThan(0.6)
  })
  it('静音和校准单音不会产生虚假的强拍', async () => {
    for (const frequency of [0, 220, 440]) {
      const data = Float32Array.from({ length: 2 * 44100 }, (_, i) =>
        Math.sin((2 * Math.PI * i * frequency) / 44100),
      )
      const grid = await analyzeRhythm(source(data, 44100), [note(0.11, 1.9)], signal)
      expect(grid).toMatchObject({
        confidence: 0,
        meterConfidence: 0,
        downbeat: 0,
        bpm: 80,
        meter: '4/4',
        fifths: 0,
      })
    }
  })
  it('缺少打击声时用校正音符估计拍速，提示复核', async () => {
    const notes = Array.from({ length: 12 }, (_, i) => note(0.2 + i * 0.5, 0.6 + i * 0.5))
    const result = await analyzeRhythm(source(new Float32Array(7 * 22050)), notes, signal)
    expect(result.bpm).toBe(120)
    expect(result.downbeat).toBeCloseTo(0.2)
    expect(result.confidence).toBeLessThan(0.45)
    expect(result.meterConfidence).toBeLessThan(0.45)
  })
  it('从十分钟原始音频中抽取拍点，保持长时基准且不修改采样', async () => {
    const rate = 8000
    const data = new Float32Array(600 * rate)
    for (let i = 0; i < 1370; i++) data[Math.round((0.17 + (i * 60) / 137) * rate)] = i % 4 ? 0.5 : 1
    const original = data.slice()
    const estimate = await analyzeRhythm(source(data, rate), [], signal)
    expect(estimate.bpm).toBe(137)
    expect(estimate.meter).toBe('4/4')
    expect(Math.abs(estimate.downbeat - 0.17)).toBeLessThan(0.02)
    expect(data.every((v, i) => v === original[i])).toBe(true)
  })
  it('稳定但无重音的节拍不能确定拍号', async () => {
    const data = new Float32Array(22050 * 8)
    for (let i = 0; i < data.length; i += 11025) data[i] = 1
    const result = await analyzeRhythm(source(data), [], signal)
    expect(result.bpm).toBe(120)
    expect(result.meterConfidence).toBeLessThan(0.45)
  })
  it('短片段也支持中途取消，限制十分钟', async () => {
    const c = new AbortController()
    await expect(
      analyzeRhythm(clicks('3/4', 120, 0), [], c.signal, () => c.abort()),
    ).rejects.toMatchObject({ name: 'AbortError' })
    await expect(analyzeRhythm(source(new Float32Array(601 * 100), 100), [], signal)).rejects.toThrow()
  })
  it.each([
    [[62, 64, 66, 67, 69, 71, 73, 74], 2, false],
    [[65, 67, 69, 70, 72, 74, 76, 77], -1, false],
    [[57, 59, 60, 62, 64, 65, 67, 69], 0, true],
    [[64, 66, 67, 69, 71, 72, 74, 76], 1, true],
  ] as const)('按已校正的音级分布估计调号与大小调 %j', (pitches, fifths, minor) => {
    const key = estimateVocalKey(pitches.map((p, i) => note(i, i + 0.8, p)))
    expect(key).toMatchObject({ fifths, minor })
    expect(key.keyConfidence).toBeGreaterThan(0.45)
  })
  it('稀疏人声可参考原始混音中的持续和弦，可靠的旋律判定优先', async () => {
    const rate = 44100
    const chord = Float32Array.from({ length: rate * 3 }, (_, i) => {
      const phase = (2 * Math.PI * i) / rate
      return 0.2 * (Math.sin(174.61 * phase) + Math.sin(220 * phase) + Math.sin(261.63 * phase))
    })
    const audio = source(chord, rate, true)
    const estimate = await analyzeRhythm(audio, [note(0.1, 1.3, 65)], signal)
    expect(estimate).toMatchObject({ fifths: -1, minor: false })
    expect(estimate.keyConfidence).toBeGreaterThan(0.45)
    const melody = [62, 64, 66, 67, 69, 71, 73, 74].map((p, i) => note(i / 4, (i + 1) / 4, p))
    expect(await analyzeRhythm(audio, melody, signal)).toMatchObject(estimateVocalKey(melody))
  })
  it('宽带噪声没有可用调号', async () => {
    let seed = 234
    const noise = Float32Array.from({ length: 22050 * 4 }, () => {
      seed = (1664525 * seed + 1013904223) >>> 0
      return seed / 2 ** 32 - 0.5
    })
    expect(await analyzeRhythm(source(noise), [], signal)).toMatchObject({
      fifths: 0,
      keyConfidence: 0,
    })
  })
  it('不足三个音级不给出明确调性', () => {
    expect(estimateVocalKey([note(0, 1), note(1, 2, 72)])).toMatchObject({
      keyConfidence: 0,
      fifths: 0,
    })
  })
})

describe('人声的原曲时序与标准谱', () => {
  it('原曲模式默认拍号和旧版时序完全一致', () => {
    const notes = [note(0.16, 2.18), note(2.56, 2.65), note(2.65, 4.98)]
    expect(exactVocalSteps(notes, 5, grid)).toEqual(vocalSteps(notes, 5, 120))
  })
  it('原曲模式不移动任何音符，手工强拍可落在后续小节', () => {
    const list = [note(0.017, 2.482, 70), note(2.953, 4.999, 62)]
    const opts: VocalGrid = { ...grid, meter: '6/8', downbeat: 1.83, fifths: -1 }
    const steps = exactVocalSteps(list, 5, opts)
    expect(steps[0]).toMatchObject({ start: 0, offset: 0, bar: '0', midi: null })
    expect(steps[1]).toMatchObject({ beats: 6, unit: 0.5, name: 'B♭4', tieOut: true, fifths: -1 })
    expect(steps[2]).toMatchObject({ bar: '1', tieIn: true, offset: 0 })
    expect(steps[2].start / 2).toBeCloseTo(0.33)
    steps
      .filter((s) => s.midi !== null && !s.tieIn)
      .forEach((s, i) => expect(s.start / 2).toBeCloseTo(list[i].start, 10))
    steps
      .filter((s) => s.midi !== null && !s.tieOut)
      .forEach((s, i) => expect((s.start + s.length) / 2).toBeCloseTo(list[i].end, 10))
    expect(steps.reduce((a, s) => a + s.length, 0) / 2).toBeCloseTo(5, 10)
  })
  it('弱起、附点、同音再起、休止、跨小节和调号使用精确字形', () => {
    const notes = [note(0.01, 0.23, 70), note(0.266, 0.99, 70), note(1.27, 2.59, 67)]
    const steps = quantizeVocalSteps(notes, 3.25, { ...grid, meter: '3/4', downbeat: 0.26, fifths: -1 })
    expect(steps[0]).toMatchObject({ bar: '0', length: 0.5, name: 'B♭4', tieOut: false })
    expect(steps[1]).toMatchObject({ bar: '1', length: 1.5, tieIn: false, tieOut: false })
    expect(steps[2]).toMatchObject({ midi: null, length: 0.5 })
    expect(steps[3]).toMatchObject({ midi: 67, tieOut: true, offset: 2 })
    expect(steps[4]).toMatchObject({ midi: 67, tieIn: true, bar: '2' })
    expect(steps.at(-1)?.midi).toBeNull()
    expect(steps.every((s) => !duration(s).quantized)).toBe(true)
    const meter = scoreMeter(steps, 0, steps.length - 1)
    expect(meter.at(0.5)).toMatchObject({ beat: 1, accent: 'strong' })
  })
  it('仅为完整三连音标注 3:2，复合拍的普通八分音符不加连音标记', () => {
    const trio = [note(0, 0.16), note(0.165, 0.32), note(0.333, 0.494)]
    const steps = quantizeVocalSteps(trio, 0.5, grid)
    expect(steps).toHaveLength(3)
    for (const s of steps) {
      expect(s.tuplet).toBe(3)
      expect(s.length).toBeCloseTo(1 / 3)
      expect(duration(s)).toMatchObject({ base: 8, quantized: false })
    }
    const compound = quantizeVocalSteps([note(0, 0.25), note(0.25, 0.5), note(0.5, 0.75)], 0.75, {
      ...grid,
      meter: '6/8',
    })
    expect(
      compound.every((s) => !s.tuplet && s.unit === 0.5 && s.beats === 6 && s.length === 0.5),
    ).toBe(true)
  })
  it('密集短音不吞掉后续起音，各种速度都连续且不溢出小节', () => {
    const notes = [note(0, 0.04), note(0.04, 0.082), note(0.082, 0.53), note(0.61, 1.9)]
    for (const bpm of [30, 79.5, 120, 200]) {
      const steps = quantizeVocalSteps(notes, 2, { ...grid, bpm, downbeat: 0.6 })
      expect(steps.filter((s) => s.midi !== null && !s.tieIn)).toHaveLength(4)
      for (const [i, s] of steps.entries()) {
        expect(duration(s).quantized).toBe(false)
        expect(s.length).toBeGreaterThan(0)
        expect(s.offset + s.length).toBeLessThanOrEqual(4 + 1e-8)
        expect(s.tieIn).toBe(steps[i - 1]?.tieOut ?? false)
        expect(s.start).toBeCloseTo(i ? steps[i - 1].start + steps[i - 1].length : 0)
      }
    }
  })
  it('量化时间可还原到原曲的手动强拍，6/8 弱起不影响边界', () => {
    const settings: VocalGrid = { ...grid, meter: '6/8', downbeat: 1.88 }
    const steps = quantizeVocalSteps([note(1.88, 2.63)], 3.34, settings)
    const first = steps.find((s) => s.midi !== null)!
    expect(steps[0]).toMatchObject({ bar: '0', length: 0.75, midi: null })
    expect(first).toMatchObject({ bar: '2', offset: 0, length: 1.5 })
    expect((first.start * 60) / settings.bpm - quantizedOffsetSeconds(settings)).toBeCloseTo(
      settings.downbeat,
      10,
    )
  })
  it('随机短音和休止下，每个起音都存在，时值可显示且不跨小节', () => {
    let seed = 42
    function random() {
      seed = (1664525 * seed + 1013904223) >>> 0
      return seed / 2 ** 32
    }
    for (let j = 0; j < 64; j++) {
      const meter = vocalMeters[j % vocalMeters.length]
      const opts = { meter, downbeat: random() * 1.5, bpm: 30 + 170 * random(), fifths: (j % 15) - 7 }
      let cursor = 0
      const notes = Array.from({ length: 48 }, () => {
        const start = cursor + (random() < 0.4 ? 0 : random() ** 2 / 2)
        cursor = start + 0.02 + random() ** 2 * 0.7
        return note(start, cursor, Math.floor(random() * 128))
      })
      const steps = quantizeVocalSteps(notes, cursor + random(), opts)
      expect(steps.filter((s) => s.midi !== null && !s.tieIn).map((s) => s.midi)).toEqual(
        notes.map((n) => n.midi),
      )
      expect(
        steps.every((s, i) => {
          const previous = steps[i - 1]
          return (
            s.length > 0 &&
            !duration(s).quantized &&
            s.offset >= 0 &&
            s.offset + s.length <= s.unit * s.beats! + 1e-8 &&
            Math.abs(s.start - (i ? previous.start + previous.length : 0)) < 1e-8 &&
            s.tieIn === (previous?.tieOut ?? false) &&
            (!s.tieIn || (s.midi !== null && s.midi === previous.midi))
          )
        }),
      ).toBe(true)
      expect(steps.at(-1)?.tieOut).toBe(false)
    }
  })
  it('拒绝无效覆盖、超限与重叠输入', () => {
    for (const convert of [exactVocalSteps, quantizeVocalSteps]) {
      const notes = [note(0, 0.2)]
      for (const override of [
        { bpm: 0 },
        { bpm: NaN },
        { downbeat: -0.1 },
        { downbeat: '' as unknown as number },
        { downbeat: NaN },
        { downbeat: 1.01 },
        { fifths: 8 },
        { fifths: 0.5 },
        { meter: '3/8' as VocalMeter },
      ])
        expect(() => convert(notes, 1, { ...grid, ...override })).toThrow()
      expect(() => convert([...notes, note(0.1, 0.5)], 1, grid)).toThrow()
      expect(() => convert([], 1, grid)).toThrow()
      expect(() => convert(notes, 601, grid)).toThrow()
      expect(() =>
        convert(
          Array.from({ length: 5001 }, (_, i) => note(i / 10, i / 10 + 0.1 - 1e-8)),
          501,
          grid,
        ),
      ).toThrow()
    }
  })
})
