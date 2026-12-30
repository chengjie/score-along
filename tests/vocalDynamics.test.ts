import { describe, expect, it } from 'vitest'
import { isolateLead, segmentPitches, trackMelody, vocalRate } from '../src/learning/vocalImport'
import { refineNotes } from '../src/learning/vocalRefine'

// Synthetic single-tone calibration and numeric model labels only.
const signal = new AbortController().signal
const note = (start: number, end: number, midi = 69) => ({ start, end, midi })
const samples = (rate: number, seconds: number, amplitude: (time: number) => number, hz = 440) =>
  Float32Array.from(
    { length: rate * seconds },
    (_, i) => amplitude(i / rate) * Math.sin((2 * Math.PI * hz * i) / rate),
  )
const hold = (n: number, midi = 69): number[] => Array(n).fill(midi)
const line = (midi: number[], confidence = 0.95) =>
  midi.map((m, i): [number, number, number] => [i / 100, m, confidence])

// A single fundamental, first stationary and then with mild vibrato.
// The two trailing pulses exercise sparse short and low-level material.
function stereoCalibration(wide: boolean) {
  const left = new Float32Array(9 * vocalRate),
    right = left.slice(),
    octaveError = left.slice()
  let phase = 0
  for (let i = 0; i < left.length; i++) {
    const t = i / vocalRate
    const moving = t >= 3.6 && t < 5.6
    const gain = moving || (t >= 0.2 && t < 0.9) ? 0.23 : 0
    const shift = moving ? 0.32 * Math.sin(t * 2 * Math.PI * 5) : 0
    phase += (2 * Math.PI * 440 * 2 ** (shift / 12)) / vocalRate
    const pulse = t >= 8.1 && t < 8.16 ? 0.25 : t >= 8.5 && t < 8.8 ? 0.007 : 0
    const v =
      gain *
        (Math.sin(phase) +
          0.7 * Math.sin(2 * phase) +
          0.55 * Math.sin(3 * phase) +
          0.44 * Math.sin(4 * phase) +
          0.27 * Math.sin(5 * phase)) +
      pulse * Math.sin(phase)
    const side = wide ? 0.13 * Math.sin(t * 2 * Math.PI * 167) : 0.02 * v
    left[i] = v + side
    right[i] = v - side
    octaveError[i] = moving ? 0.3 * Math.sin(phase / 2) : v
  }
  return { left, right, octaveError }
}

describe('轻量歌曲分析的音量与起音', () => {
  it('声道仅有增益差的清唱保留稀疏短音与弱音，不标伴奏', async () => {
    const { left, right } = stereoCalibration(false)
    const lead = await isolateLead(left, right, signal)
    const notes = await trackMelody(lead, 440, signal, undefined, 'mix', { left, right })
    expect(notes).toMatchObject([note(0.2, 0.9), note(3.6, 5.6), note(8.1, 8.16), note(8.5, 8.8)])
    expect(notes.every((n) => !n.review)).toBe(true)
  })
  it('立体声原始谐波纠正分离后的低八度锁定，保留清晰但疑似伴奏的音供核对', async () => {
    const { left, right, octaveError } = stereoCalibration(true)
    const notes = await trackMelody(octaveError, 440, signal, undefined, 'mix', { left, right })
    expect(notes[0]).toMatchObject({ ...note(0.2, 0.9), review: 'backing' })
    expect(notes[0].confidence).toBeLessThan(0.65)
    expect(notes[1]).toMatchObject(note(3.6, 5.6))
    expect(notes[1].review).toBeUndefined()
    expect(notes[1].confidence).toBeGreaterThanOrEqual(0.65)
    expect(notes[2]).toMatchObject(note(8.1, 8.16))
    expect(notes.every((n) => !n.review || (n.confidence ?? 1) < 0.65)).toBe(true)
  })
  it('音量骤降 38 dB 后，低电平尾音仍有完整的起止时间', async () => {
    const x = samples(vocalRate, 1, (t) => (t < 0.5 ? 0.8 : 0.01))
    expect(await trackMelody(x, 440, signal)).toMatchObject([note(0, 1)])
  })
  it('保留有直接证据的 60 ms 短音，拒绝同长度的低可信轨迹', async () => {
    const x = samples(vocalRate, 1, (t) => (t >= 0.4 && t < 0.46 ? 0.35 : 0))
    expect(await trackMelody(x, 440, signal)).toMatchObject([note(0.4, 0.46)])
    expect(refineNotes([], line(hold(6), 0.6), 1, 440)).toEqual([])
    expect(refineNotes([], line(hold(6)), 1, 440)).toMatchObject([note(0, 0.06)])
  })
  it('识别未完全静音的同音再起，保留连续弱化的单音', async () => {
    const x = samples(vocalRate, 1, (t) => (t >= 0.44 && t < 0.5 ? 0.035 : 0.35))
    expect(await trackMelody(x, 440, signal)).toMatchObject([note(0, 0.5), note(0.5, 1)])
    const sustained = samples(vocalRate, 1, (t) => 0.4 - 0.37 * t)
    expect(await trackMelody(sustained, 440, signal)).toMatchObject([note(0, 1)])
  })
  it.each([110, 183, 220, 261.63])(
    '在持续的 %i Hz 居中干扰中提取 1 秒前景，前奏和尾奏不成音',
    async (hz) => {
      const foreground = samples(vocalRate, 4, (t) => (t >= 1.5 && t < 2.5 ? 0.4 : 0))
      const left = samples(vocalRate, 4, () => 0.27, hz).map((v, i) => v + foreground[i])
      const lead = await isolateLead(left, undefined, signal)
      const notes = await trackMelody(lead, 440, signal, undefined, 'mix', { left })
      expect(notes).toHaveLength(1)
      expect(notes[0].midi).toBe(69)
      expect(notes[0].start).toBeCloseTo(1.5, 1)
      expect(notes[0].end).toBeCloseTo(2.5, 1)
    },
  )
  it('持续校准音没有其他前景时不当作伴奏，零值帧保持静音', async () => {
    for (const start of [0, 0.5]) {
      const left = samples(vocalRate, 2, (t) => (t >= start && t < 2 - start ? 0.4 : 0))
      const lead = await isolateLead(left, undefined, signal)
      expect(await trackMelody(lead, 440, signal, undefined, 'mix', { left })).toMatchObject([
        note(start, 2 - start),
      ])
    }
  })
})

describe('导入时的旋律连续性', () => {
  it('连续颤音只成一个音，滑音按两侧的稳定音高切分，不吞掉中间确实停留的音高', () => {
    const vibrato = Float32Array.from(
      { length: 50 },
      (_, i) => 69 + 1.15 * Math.sin((2 * Math.PI * 5 * i) / 50),
    )
    expect(segmentPitches(vibrato, 1)).toEqual([note(0, 1)])
    const glide = Float32Array.from([
      ...hold(15),
      ...Array.from({ length: 8 }, (_, i) => 69 + (i + 1) / 3),
      ...hold(15, 72),
    ])
    expect(segmentPitches(glide, 0.76)).toEqual([note(0, 0.38), note(0.38, 0.76, 72)])
    const landing = Float32Array.from([...hold(15), ...hold(4, 70), ...hold(15, 72)])
    expect(segmentPitches(landing, 0.68).map((n) => n.midi)).toEqual([69, 70, 72])
  })
  it('轻量混音纠正短暂的倍频锁定，清唱保留真实跳进', () => {
    const pitches = Float32Array.from([...hold(10), ...hold(4, 81), ...hold(10)])
    expect(segmentPitches(pitches, 0.48, { mixed: true })).toEqual([note(0, 0.48)])
    expect(segmentPitches(pitches, 0.48).map((n) => n.midi)).toEqual([69, 81, 69])
  })
  it('只校正两侧和轨迹都支持的孤立八度偏差，保留原始起音和待核对标记', () => {
    const events = [note(0, 0.3, 67), note(0.3, 0.45, 81), note(0.45, 0.8, 70)]
    const track = (pitch: number) => line([...hold(30, 67), ...hold(15, pitch), ...hold(35, 70)])
    const mixed = refineNotes(events, track(69), 0.8, 440, 'mix')
    expect(mixed[1]).toMatchObject(note(0.3, 0.45))
    expect(mixed[1].confidence).toBeLessThan(0.65)
    expect(refineNotes(events, track(69), 0.8, 440, 'dry')).toMatchObject(events)
    expect(refineNotes(events, track(81), 0.8, 440, 'mix')).toMatchObject(events)
    const sparse = track(69).filter(([t]) => t < 0.35 || t >= 0.43)
    expect(refineNotes(events, sparse, 0.8, 440, 'mix')).toMatchObject(events)
    expect(events[1].midi).toBe(81)
  })
  it('原生轨迹发生 20 ms 缺帧时，不延长两侧同音的时值', () => {
    const track = line(hold(40)).filter(([t]) => t < 0.2 || t >= 0.22)
    expect(refineNotes([], track, 0.4, 440)).toMatchObject([note(0, 0.2), note(0.22, 0.4)])
  })
  it('分离后低能量伴奏不成音，重新起音的时间对齐 16 kHz 预览', () => {
    const events = [note(0, 0.2), note(0.2, 0.8), note(0.8, 1)]
    const left = samples(44100, 1, () => 0.4)
    const lead = samples(16000, 1, (t) =>
      t < 0.2 || t >= 0.8 ? 0.01 : t >= 0.44 && t < 0.5 ? 0.035 : 0.35,
    )
    const result = refineNotes(events, line(hold(100)), 1, 440, 'mix', { left, lead })
    expect(result).toMatchObject([note(0.2, 0.5), note(0.5, 0.8)])
    const quiet = samples(44100, 1, (t) => (t >= 0.4 && t < 0.6 ? 0 : 0.35))
    expect(refineNotes([note(0, 1)], line(hold(100)), 1, 440, 'dry', { left: quiet })).toMatchObject([
      note(0, 0.4),
      note(0.6, 1),
    ])
  })
})
