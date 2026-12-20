import { expect, test } from 'vitest'
import { analyze, length } from '../src/capture/process'

// Deterministic mono input. Amplitudes are linear, noise is specified as RMS.
function input(noise: number, level: number, onset = 1, rate = 48000) {
  let seed = 7
  const data = Float32Array.from({ length: rate * length }, (_, i) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return (
      (seed / 2 ** 32 - 0.5) * Math.sqrt(12) * noise +
      (i >= onset * rate ? level * Math.sin((2 * Math.PI * i * 440) / rate) : 0)
    )
  })
  return data
}

test.each([44100, 48000])('brief start transient does not bury a clear take at %i Hz', (rate) => {
  const data = input(0.001, 0.1, 1, rate)
  data.fill(0.6, Math.floor(rate * 0.23), Math.floor(rate * 0.29))
  const report = analyze(data, rate, 440)
  expect(report.error).toBeUndefined()
  expect(report.noise).toBeCloseTo(-60, 0)
  expect(report.take?.hz).toBeCloseTo(440, 0)
})
test('early breath after a short quiet portion still leaves a usable baseline', () => {
  const report = analyze(input(0.001, 0.1, 0.3), 48000, 440)
  expect(report.error).toBeUndefined()
  expect(report.noise).toBeLessThan(-55)
  expect(report.take?.hz).toBeCloseTo(440, 0)
})
test('gain alone does not reject an equally clean single note', () => {
  for (const gain of [0.25, 1, 1.5]) {
    const report = analyze(input(0.016 * gain, 0.26 * gain), 48000, 440)
    expect(report.error).toBeUndefined()
    expect(report.take?.hz).toBeCloseTo(440, 0)
  }
})
test('a stable note still needs to rise above sustained background noise', () => {
  const report = analyze(input(0.025, 0.09), 48000, 440)
  expect(report.take).toBeUndefined()
  expect(report.error).toContain('底噪')
})
test('a target tone already present throughout preparation needs a distinct cue', () => {
  const report = analyze(input(0.001, 0.09, 0), 48000, 440)
  expect(report.take).toBeUndefined()
  expect(report.error).toContain('准备')
})
test('one loud peak cannot disguise a sustained note near the noise floor', () => {
  const data = input(0.018, 0.064)
  data[44500] = 0.89
  expect(analyze(data, 48000, 440).take).toBeUndefined()
})
test('moderate noise prompts a listening check without discarding a stable take', () => {
  const report = analyze(input(0.016, 0.12), 48000, 440)
  expect(report.contrast).toBeGreaterThanOrEqual(12)
  expect(report.contrast).toBeLessThan(18)
  expect(report.take).toBeDefined()
})
test('a clipped startup click is discarded, clipping inside the note is still blocked', () => {
  const data = input(0.001, 0.09)
  data.fill(1, 7200, 7480)
  expect(analyze(data, 48000, 440).take).toBeDefined()
  data.fill(1, 90000, 90040)
  expect(analyze(data, 48000, 440).error).toContain('削波')
})

import { InputProbe, removeRumble } from '../src/capture/health'
test.each([44100, 48000])(
  'low frequency wind rejection preserves the target and physical clipping at %i Hz',
  (rate) => {
    const audio = input(0.001, 0.1, 1, rate)
    for (let i = 0; i < audio.length; i++) audio[i] += 0.08 * Math.sin((2 * Math.PI * 50 * i) / rate)
    expect(analyze(audio, rate, 440).take).toBeUndefined()
    expect(analyze(removeRumble(audio, rate), rate, 440).take?.hz).toBeCloseTo(440, 0)
    audio.fill(1, rate, rate + 32)
    expect(analyze(removeRumble(audio, rate), rate, 440).error).toContain('削波')
  },
)
test('probe waits for background and resets when switching routes', () => {
  const probe = new InputProbe(),
    a = new Float32Array(4096).fill(0.001)
  for (let t = 0; t < 1000; t += 100) probe.sample(a, 48000, t)
  expect(probe.sample(a.fill(0.1), 48000, 1200)?.snr).toBe(40)
  probe.reset()
  expect(probe.sample(a, 44100, 1400)?.snr).toBeNull()
})
