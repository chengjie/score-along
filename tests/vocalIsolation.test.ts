import { describe, expect, it } from 'vitest'
import { isolateLead, vocalRate } from '../src/learning/vocalImport'

const signal = new AbortController().signal
const tone = (hz: number, i: number) => Math.sin((2 * Math.PI * hz * i) / vocalRate)
const level = (data: Float32Array, hz: number) =>
  Math.abs((2 * data.reduce((sum, v, i) => sum + v * tone(hz, i), 0)) / data.length)

describe('轻量分离的单声道保护', () => {
  it('双单声道与原生单声道一致，高频干扰相对基音衰减', async () => {
    const input = Float32Array.from(
      { length: vocalRate },
      (_, i) => 0.4 * tone(220, i) + 0.4 * tone(2631, i),
    )
    const mono = await isolateLead(input, undefined, signal)
    const dual = await isolateLead(input, input.slice(), signal)
    expect(dual.every((s, i) => s === mono[i])).toBe(true)
    expect(level(mono, 220)).toBeGreaterThan(0.26)
    expect(level(mono, 2631)).toBeLessThan(level(mono, 220) * 0.5)
  })

  it('没有明显高频干扰时保留孤立的高低基音及较弱泛音', async () => {
    for (const hz of [110, 880, 1200]) {
      const input = Float32Array.from(
        { length: vocalRate },
        (_, i) => 0.5 * tone(hz, i) + 0.05 * tone(2 * hz, i),
      )
      const output = await isolateLead(input, undefined, signal)
      expect(level(output, hz)).toBeGreaterThan(0.47)
      expect(level(output, 2 * hz)).toBeGreaterThan(0.043)
    }
  })

  it('存在真实左右差异时仍用立体声中心提取，保留居中高频', async () => {
    const right = Float32Array.from({ length: vocalRate }, (_, i) => 0.4 * tone(2450, i))
    const left = right.map((x, i) => x + 0.35 * tone(225, i))
    const output = await isolateLead(left, right, signal)
    expect(level(output, 2450)).toBeGreaterThan(0.37)
    expect(level(output, 225)).toBeLessThan(0.035)
  })

  it('全静音保持零值，预取消不启动分析', async () => {
    const input = new Float32Array(vocalRate)
    const output = await isolateLead(input, undefined, signal)
    expect(output.every((v) => v === 0)).toBe(true)
    await expect(isolateLead(input, input, AbortSignal.abort())).rejects.toMatchObject({
      name: 'AbortError',
    })
  })
})
