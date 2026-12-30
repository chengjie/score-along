import { describe, expect, it } from 'vitest'
import { vocalYin } from '../src/learning/vocalYin'

function tone(hz: number, amplitudes = [1], phase = 0) {
  return Float32Array.from({ length: 960 }, (_, i) => {
    const angle = (2 * Math.PI * hz * i) / 16000
    return amplitudes.reduce((s, a, j) => s + 0.2 * a * Math.sin((j + 1) * angle + phase), 0)
  })
}

describe('离线人声二次核对的 YIN 周期检测', () => {
  it.each([70, 112.2, 220, 441, 695, 837, 958.5, 1100])(
    '保留 %s Hz 的小数音高，强二次、三次谐波或缺失基频不会把音高移到另一八度',
    (hz) => {
      for (const amplitudes of [[1], [0.2, 1], [0, 1, 0.7], [0.15, 0.2, 1, 0.25]]) {
        const result = vocalYin(tone(hz, amplitudes, 0.35), 0.03, 440)
        expect(result).toBeDefined()
        expect(result!.clarity).toBeGreaterThan(0.9)
        expect(result!.clarity).toBeLessThanOrEqual(1)
        expect(Math.abs(result!.midi - 69 - 12 * Math.log2(hz / 440))).toBeLessThan(0.05)
      }
    },
  )

  it('使用局部音高跟踪轻微颤音，并按用户 A4 校准，保留原始音频', () => {
    const lead = Float32Array.from({ length: 8000 }, (_, i) => {
      const t = (i * Math.PI * 2) / 16000
      return 0.2 * Math.sin(220 * t + 0.7 * Math.sin(5 * t))
    })
    const copy = lead.slice()
    for (const time of [0.1, 0.15, 0.2]) {
      const hz = 220 + 3.5 * Math.cos(2 * Math.PI * time * 5)
      const result = vocalYin(lead, time, 442)
      expect(Math.abs(result!.midi - 69 - 12 * Math.log2(hz / 442))).toBeLessThan(0.04)
    }
    expect(lead.every((v, i) => v === copy[i])).toBe(true)
  })

  it('静音、直流、噪声和缺失的中心帧均不能作为音高证据', () => {
    const lead = tone(220)
    const noise = new Float32Array(lead.length)
    let seed = 7
    for (let i = 0; i < noise.length; i++) {
      seed = (1664525 * seed + 1013904223) >>> 0
      noise[i] = seed / 2 ** 32 - 0.5
    }
    const noisy = vocalYin(
      lead.map((x, i) => x + 0.3 * noise[i]),
      0.03,
      440,
    )
    expect(noisy!.midi).toBeCloseTo(57, 1)
    expect(noisy!.clarity).toBeLessThan(vocalYin(lead, 0.03, 440)!.clarity)
    expect(vocalYin(noise, 0.03, 440)).toBeUndefined()
    expect(vocalYin(lead.fill(0, 400, 560), 0.03, 440)).toBeUndefined()
    expect(vocalYin(lead.fill(0), 0.03, 440)).toBeUndefined()
    expect(vocalYin(lead.fill(0.1), 0.03, 440)).toBeUndefined()
  })

  it('不在边缘补齐缺帧，拒绝异常样本、时间和基准频率', () => {
    const lead = tone(440)
    for (const time of [-1, 0.029, 0.031, NaN, Infinity])
      expect(vocalYin(lead, time, 440)).toBeUndefined()
    for (const a4 of [0, -440, Infinity, NaN]) expect(vocalYin(lead, 0.03, a4)).toBeUndefined()
    expect(vocalYin(lead.subarray(1), 0.03, 440)).toBeUndefined()
    lead[480] = NaN
    expect(vocalYin(lead, 0.03, 440)).toBeUndefined()
  })
})
