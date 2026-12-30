import { describe, expect, it } from 'vitest'
import { vocalSpectrum } from '../src/learning/vocalSpectrum'

const rate = 16000
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12)
function tone(frequency: number | ((t: number) => number), gains = [0.2, 0.12, 0.08, 0.05]) {
  let phase = 0
  return Float32Array.from({ length: rate }, (_, i) => {
    const f = typeof frequency === 'number' ? frequency : frequency(i / rate)
    phase += (2 * Math.PI * f) / rate
    return gains.reduce((v, gain, k) => v + gain * Math.sin(phase * (k + 1)), 0)
  })
}

describe('人声多谐波独立复核', () => {
  it.each([82.41, 113.5, 225.8, 392, 440, 724.2, 988])('跟踪 %i Hz 的分数音高并应用调音基准', (f) => {
    const lead = tone(f)
    const at = vocalSpectrum(lead, 442)
    const before = lead.slice()
    const reading = at(34)!
    expect(Math.abs(reading.pitch - (69 + 12 * Math.log2(f / 442)))).toBeLessThan(0.08)
    expect(reading.confidence).toBeGreaterThan(0.8)
    expect(reading.confidence).toBeLessThanOrEqual(1)
    expect(at(34)).toEqual(reading)
    expect(lead).toEqual(before)
  })

  it('第二谐波占优时仍返回基频而非高八度', () => {
    const at = vocalSpectrum(tone(220, [0.044, 0.26, 0.13, 0.08, 0.05]), 440)
    expect(at(47)?.pitch).toBeCloseTo(57, 1)
  })

  it('按 10 毫秒时钟定位滑音与颤音，按需查询帧不受调用顺序影响', () => {
    const curve = (t: number) => 58 + 8 * t + 0.65 * Math.sin(2 * Math.PI * 5 * t)
    const at = vocalSpectrum(
      tone((t) => hz(curve(t))),
      440,
    )
    for (const tick of [25, 85, 45, 50, 55, 20, 35, 40, 25]) {
      const reading = at(tick)!
      expect(Math.abs(reading.pitch - curve(tick / 100))).toBeLessThan(0.13)
      expect(reading.confidence).toBeGreaterThan(0.65)
    }
  })

  it('静音、弱残响、孤立纯音、噪声和中间静音无独立证据', () => {
    let state = 20
    const noise = Float32Array.from({ length: rate }, () => {
      state = (state * 16807) % 2147483647
      return state / 2147483647 - 0.5
    })
    const gap = tone(220)
    gap.fill(0, 7920, 8080)
    for (const input of [
      new Float32Array(rate),
      tone(220).map((x) => x * 0.001),
      tone(220, [0.2]),
      noise,
      gap,
    ]) {
      expect(vocalSpectrum(input, 440)(50)).toBeUndefined()
    }
  })

  it.each([
    [83, 88],
    [110, 117],
    [220, 228],
    [220, 247],
    [220, 311],
    [220, 330],
    [220, 440],
  ])('不为等响的 %i Hz 和 %i Hz 竞争声部强选主音', (a, b) => {
    const other = tone(b)
    const at = vocalSpectrum(
      tone(a).map((x, i) => x + other[i]),
      440,
    )
    for (let tick = 5; tick < 95; tick++) expect(at(tick)).toBeUndefined()
  })

  it('拒绝无效时间、录音边缘、坏采样与无效调音基准', () => {
    const lead = tone(440)
    lead[8200] = NaN
    const at = vocalSpectrum(lead, 440)
    for (const tick of [NaN, -1, 0, 0.9, 3, 50, 98, 100, Infinity]) expect(at(tick)).toBeUndefined()
    expect(at(35)).toBeDefined()
    for (const tuning of [0, NaN, Infinity, Number.MIN_VALUE])
      expect(vocalSpectrum(lead, tuning)(35)).toBeUndefined()
  })
})
