import { expect, it } from 'vitest'
import { pcm, measureDelay, plot, rate, encodeAudio, samples, wave } from '../src/learning/tape'
it('keeps real time and pitch at common input rates and exports standard PCM', () => {
  for (const r of [44100, 48000]) {
    const a = pcm(
      Float32Array.from({ length: r }, (_, i) => 0.7 * Math.sin((880 * Math.PI * i) / r)),
      r,
    )
    expect(a.length).toBe(rate)
    expect(samples(encodeAudio(a)).every((x, i) => x === a[i])).toBe(true)
    expect(new DataView(wave(a).buffer).getUint32(40, true)).toBe(rate * 2)
    expect(plot(a, 440)[3].midi).toBeCloseTo(69, 1)
  }
})
it('calibrates repeatable acoustic delay only', () => {
  const t = [800, 1600, 2400, 3200]
  expect(measureDelay([820, 1619, 2421], t)).toBe(20)
  expect(measureDelay([820, 1800, 2600], t)).toBeNull()
  expect(measureDelay([], t)).toBeNull()
})
import { flags } from '../src/learning/tape'
import { makeSteps } from '../src/learning/phrasing'
it('links reliable pitch discrepancies to a replay window, skips missing frames', () => {
  const steps = makeSteps([
    [69, 1],
    [69, 1],
  ])
  const points = Array.from({ length: 20 }, (_, i) => ({ x: i * 50, midi: i < 10 ? null : 70 }))
  expect(flags(points, 2, steps, 60, 0, 25)).toEqual([
    { index: 1, from: 0.78, to: 2, description: '小节 1 · A4 +100 ¢' },
  ])
})
