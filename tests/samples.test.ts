import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { PitchDetector } from 'pitchy'
import { harp, holes, pitchError, reference } from '../src/music'
import bank from '../src/sampleIndex.json'
import { type Tone } from '../src/tones'
import { readLevel, matchSample } from '../src/samples'
const detector = PitchDetector.forFloat32Array(8192)
const cache = new Map<string, Float32Array>()
const read = (file: string) => {
  if (cache.has(file)) return cache.get(file)!
  const buf = readFileSync('public/samples/' + file)
  const data = Float32Array.from(
    new Int16Array(buf.buffer, buf.byteOffset + 44, (buf.length - 44) / 2),
    (x) => x / 32768,
  )
  cache.set(file, data)
  return data
}
test('both Super 64 layers cover both last-hole layouts at different concert pitches', () => {
  let total = 0,
    max = 0
  for (const level of ['normal', 'accent'] as const)
    for (const top of [false, true])
      for (const hole of holes)
        for (const slide of [false, true])
          for (const draw of [false, true]) {
            const m = harp({ hole, slide, draw }, top)
            for (const a4 of [432, 440, 444]) {
              const hz = reference(m, a4)
              const match = matchSample('harmonica', hz, level)!
              expect(match.layer).toBe(level)
              expect(Math.abs(match.midi - m)).toBeLessThanOrEqual(2)
              const data = read(match.file)
              const probe = Float32Array.from({ length: 8192 }, (_, i) => {
                const pos = (i + 14000) * match.rate,
                  n = Math.floor(pos)
                return data[n] + (data[n + 1] - data[n]) * (pos - n)
              })
              const [f, c] = detector.findPitch(probe, 44100)
              expect(c).toBeGreaterThan(0.9)
              max = Math.max(max, Math.abs(pitchError(f, hz)))
              total++
            }
          }
  expect(total).toBe(576)
  expect(max).toBeLessThan(8)
})
test('all isolated roots have audio, bounded gain and valid loop boundaries', () => {
  expect(new Set(bank.map((s) => s.file)).size).toBe(246)
  for (const item of bank) {
    const data = read(item.file)
    expect(data.length).toBeGreaterThan(44100)
    let peak = 0
    for (const x of data) peak = Math.max(peak, Math.abs(x))
    expect(peak).toBeGreaterThan(0.06)
    expect(peak).toBeLessThan(0.46)
    expect(Math.abs(pitchError(item.hz, reference(item.midi, 440)))).toBeLessThan(50)
    const match = matchSample(item.instrument as Tone, reference(item.midi, 440), readLevel(item.layer))
    expect(match?.file).toBe(item.file)
    if (item.loop) {
      expect(item.loop).toBeGreaterThan(22050)
      expect(item.loop).toBeLessThan(data.length - 22050)
      expect(Math.abs(data[item.loop - 1] - data.at(-1)!)).toBeLessThan(0.001)
    } else expect(data.at(-1)).toBe(0)
  }
}, 15000)
test('pure/outside range use synthesis, dynamics prefer recordings', () => {
  expect(matchSample('pure', 440, 'normal')).toBeUndefined()
  expect(matchSample('flute', 65, 'normal')).toBeUndefined()
  expect(matchSample('guitar', reference(38, 432), 'soft')?.midi).toBe(40)
  expect(matchSample('nylon', 440, 'soft')?.layer).toBe('soft')
  expect(matchSample('harmonica', 440, 'soft')?.layer).toBe('normal')
  expect(readLevel('old')).toBe('normal')
})
