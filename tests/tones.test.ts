import { describe, expect, test } from 'vitest'
import { readTone, resolveTone, toneDuration, toneLabels, renderTone, type Tone } from '../src/tones'
import { createDetector } from '../src/detector'
import { reference } from '../src/music'

const tones = Object.keys(toneLabels) as Tone[]
test('automatic routing, overrides and invalid stored selections', () => {
  for (const k of ['harmonica', 'piano', 'guitar']) expect(resolveTone('auto', k)).toBe(k)
  for (const k of ['voice', 'general', 'theory']) expect(resolveTone('auto', k)).toBe('piano')
  for (const t of tones) expect(resolveTone(readTone(t), 'guitar')).toBe(t)
  for (const value of [null, 'constructor', 'old', '__proto__', 0, undefined])
    expect(readTone(value)).toBe('auto')
})
function rms(data: Float32Array) {
  let sum = 0
  for (const x of data) sum += x * x
  return Math.sqrt(sum / data.length)
}
describe.each(tones)('%s tuning reference', (tone) => {
  test.each([44100, 48000])('isolated reference holds its pitch at %i Hz', (rate) => {
    for (let m = 36; m <= 108; m++) {
      const hz = reference(m, 442)
      const data = renderTone(tone, hz, rate)
      expect(data.length).toBe(Math.round(toneDuration * rate))
      expect(data[0]).toBeCloseTo(0, 6)
      expect(data.at(-1)).toBeCloseTo(0, 6)
      let peak = 0
      for (const s of data) peak = Math.max(peak, Math.abs(s))
      expect(peak).toBeLessThanOrEqual(0.321)
      const start = Math.floor(rate * 0.14)
      const probe = data.slice(start, start + 4096)
      expect(rms(probe)).toBeGreaterThan(0.012)
      const detect = createDetector(probe.length, rate)
      expect(detect(probe, 0, true).signal).toBe('reference')
      const read = detect(probe, 100)
      expect(read.signal, 'MIDI ' + m).toBe('voiced')
      expect(Math.abs(1200 * Math.log2(read.hz! / hz)), 'MIDI ' + m).toBeLessThan(9)
    }
  })
})
test('same pitch has distinct timbres and plucked notes decay faster than sustained ones', () => {
  const samples = tones.map((t) => renderTone(t, 440, 48000))
  for (const [i, data] of samples.entries()) {
    for (const other of samples.slice(0, i)) {
      let cross = 0
      for (let n = 0; n < data.length; n++) cross += data[n] * other[n]
      expect(Math.abs(cross / data.length / rms(data) / rms(other))).toBeLessThan(0.99)
    }
  }
  const tail = (t: Tone) => {
    const data = samples[tones.indexOf(t)]
    return rms(data.slice(35000, 39000)) / rms(data.slice(7200, 11200))
  }
  expect(tail('piano')).toBeLessThan(0.35)
  expect(tail('guitar')).toBeLessThan(0.25)
  for (const t of ['violin', 'harmonica', 'flute'] as const) expect(tail(t)).toBeGreaterThan(0.65)
})
test('invalid reference data rejected', () => {
  for (const f of [0, NaN, Infinity, 22200, 24000])
    expect(() => renderTone('guitar', f, 48000)).toThrow()
})
