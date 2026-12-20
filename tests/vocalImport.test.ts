import { describe, it, expect } from 'vitest'
import {
  isolateLead,
  trackMelody,
  vocalRate,
  vocalSteps,
  validCorrection,
  segmentPitches,
} from '../src/learning/vocalImport'

const signal = new AbortController().signal
const tone = (i: number, hz: number) => Math.sin((2 * Math.PI * i * hz) / vocalRate)
const clip = (seconds: number, fn: (index: number, time: number) => number) =>
  Float32Array.from({ length: vocalRate * seconds }, (_, i) => fn(i, i / vocalRate))
function amplitude(data: Float32Array, hz: number, from: number, to: number) {
  let sum = 0
  for (let i = from * vocalRate; i < to * vocalRate; i++) sum += tone(i, hz) * data[i]
  return (2 * sum) / ((to - from) * vocalRate)
}

describe('本地主唱分离和提取', () => {
  it('保留正中的单音，抑制只在左声道出现的干扰，原文件保持不变', async () => {
    const left = clip(1, (i) => 0.4 * tone(i, 440) + 0.4 * tone(i, 183))
    const right = clip(1, (i) => 0.4 * tone(i, 440))
    const original = left.slice()
    const output = await isolateLead(left, right, signal)
    expect(amplitude(output, 440, 0, 1)).toBeGreaterThan(0.36)
    expect(Math.abs(amplitude(output, 183, 0, 1))).toBeLessThan(0.04)
    expect(left.every((v, i) => v === original[i])).toBe(true)
    const notes = await trackMelody(output, 440, signal)
    expect(notes).toHaveLength(1)
    expect(notes[0].midi).toBe(69)
  })
  it('单声道衰减稳定背景，较短的前景更突出', async () => {
    const input = clip(4, (i, t) => 0.36 * tone(i, 183) + (t > 1.5 && t < 2.5 ? 0.4 * tone(i, 440) : 0))
    const output = await isolateLead(input, undefined, signal)
    expect(amplitude(output, 440, 1.5, 2.5)).toBeGreaterThan(0.33)
    expect(amplitude(output, 183, 1.5, 2.5)).toBeLessThan(0.15)
  })
  it('标准音和停顿按原始时间保留，静音不补音符', async () => {
    const input = clip(2, (i, t) =>
      t > 0.3 && t < 1.6 && !(t > 0.8 && t < 1.2) ? 0.5 * tone(i, 432) : 0,
    )
    const notes = await trackMelody(input, 432, signal)
    expect(notes.map((n) => n.midi)).toEqual([69, 69])
    expect(notes[0].start).toBeCloseTo(0.3, 1)
    expect(notes[0].end).toBeCloseTo(0.8, 1)
    expect(notes[1].start).toBeCloseTo(1.2, 1)
    expect(notes[1].end).toBeCloseTo(1.6, 1)
    expect(await trackMelody(new Float32Array(24000), 440, signal)).toEqual([])
  })
  it('间隙、过短片段和单帧八度误识别', () => {
    expect(segmentPitches(new Float32Array([69, 69, 81, 69, 69, NaN, 69, 69, 69]), 0.18)).toEqual([
      { midi: 69, start: 0, end: 0.1 },
    ])
  })
  it('中途取消时不再发布分析结果', async () => {
    const c = new AbortController()
    await expect(
      isolateLead(
        clip(1, (i) => tone(i, 440)),
        undefined,
        c.signal,
        () => c.abort(),
      ),
    ).rejects.toMatchObject({ name: 'AbortError' })
    await expect(trackMelody(new Float32Array(24000), 440, c.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
    await expect(isolateLead(new Float32Array(2), new Float32Array(1), signal)).rejects.toThrow(/声道/)
  })
})
describe('旋律校正与小节映射', () => {
  const notes = [
    { start: 0.5, end: 5.5, midi: 69 },
    { start: 6, end: 6.3, midi: 69 },
  ]
  it('换速只调整小节与延音线，时长和起止时刻不变', () => {
    for (const bpm of [30, 60, 89, 174, 200]) {
      const steps = vocalSteps(notes, 8, bpm)
      expect(steps[0].midi).toBeNull()
      expect(steps.at(-1)?.midi).toBeNull()
      expect(steps.filter((s) => s.midi && !s.tieIn).map((s) => (s.start * 60) / bpm)).toEqual([0.5, 6])
      expect((steps.reduce((d, s) => d + s.length, 0) * 60) / bpm).toBeCloseTo(8)
      for (const [i, s] of steps.entries()) {
        expect(s.offset + s.length).toBeLessThanOrEqual(4 + 1e-7)
        expect(s.tieIn).toBe(steps[i - 1]?.tieOut ?? false)
        expect(s.start).toBeCloseTo(i ? steps[i - 1].start + steps[i - 1].length : 0)
      }
    }
  })
  it('拒绝越界、重叠、非法音高、超期和无音数据', () => {
    expect(validCorrection(notes, 1, { ...notes[1], start: 5.5 }, 8)).toBe(true)
    for (const n of [{ start: -1 }, { midi: 69.5 }, { end: 6.25 }, { end: NaN }, { midi: 130 }]) {
      const a = { ...notes[0], ...n }
      expect(validCorrection(notes, 0, a, 8)).toBe(false)
      expect(() => vocalSteps([a, notes[1]], 8, 90)).toThrow()
    }
    expect(() => vocalSteps([], 8, 90)).toThrow()
    expect(() => vocalSteps(notes, 601, 90)).toThrow()
  })
})
