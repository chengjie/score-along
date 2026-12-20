import { test, expect } from 'vitest'
import { earTypes, earTask, tapMatch, vocalReport, scales } from '../src/learning/musicianship'
test('every ear option can be drawn and intervals match label and direction', () => {
  earTypes.forEach((_, i) => {
    const bank = Array.from({ length: 600 }, (_, k) => earTask(i, k))
    if (i !== 8) expect(new Set(bank.map((t) => t.answer)).size).toBe(bank[0].labels.length)
    else expect(new Set(bank.map((t) => t.answer)).size).toBe(128)
  })
  for (let k = 0; k < 12; k++) {
    const a = earTask(2, k),
      b = earTask(3, k),
      c = earTask(4, k)
    expect(a.notes[0] - a.base).toBe(k + 1)
    expect(b.base - b.notes[0]).toBe(k + 1)
    expect(c.notes[1] - c.notes[0]).toBe(k + 1)
  }
  expect(earTask(5, 0).notes).toEqual([60, 64, 67])
  expect(earTask(6, 2).notes).toEqual([60, 64, 67, 70])
  expect(tapMatch([1, 0, 1], [0, 700], 350)).toBe(100)
  expect(tapMatch([1, 0, 1], [0, 0, 700], 350)).toBeLessThan(75)
})
const probe = (m: (t: number) => number | null, n = 5000) =>
  Array.from({ length: n / 10 + 1 }, (_, i) => ({ ms: i * 10, midi: m(i * 10), db: -23 }))
test('pitch range uses sustained endpoints, not a spike', () => {
  const r = vocalReport(
    probe((t) => (t === 100 ? 80 : t < 1500 ? 55 : 64)),
    0,
    60,
    0,
    5000,
    25,
  )!
  expect([r.low, r.high]).toEqual([55, 64])
  expect(
    vocalReport(
      probe(() => null),
      0,
      60,
      0,
      5000,
      25,
    ),
  ).toBeNull()
})
test('periodic vibrato is distinct from a steady note and interrupted spans', () => {
  const wave = (t: number) => 60 + 0.32 * Math.sin((2 * Math.PI * t * 5) / 1000)
  const r = vocalReport(probe(wave), 3, 60, 0, 5000, 25)!
  expect(r.rate).toBe(5)
  expect(r.amplitude).toBe(32)
  expect(
    vocalReport(
      probe(() => 60),
      3,
      60,
      0,
      5000,
      25,
    )?.rate,
  ).toBeNull()
  expect(
    vocalReport(
      probe((t) => (t % 900 < 200 ? null : wave(t))),
      3,
      60,
      0,
      5000,
      25,
    )?.rate,
  ).toBeNull()
})
test('all three scales, onset, duration and missing frames', () => {
  for (const [i, scale] of scales.entries()) {
    const len = scale.length * 1000
    const r = vocalReport(
      probe(
        (t) => (t < 120 ? null : 60 + scale[Math.min(scale.length - 1, Math.floor(t / 1000))]),
        len,
      ),
      1,
      60,
      i,
      len,
      25,
    )!
    expect(r.score).toBeGreaterThan(95)
    expect(r.onset).toBe(120)
    expect(r.hits.length).toBe(scale.length)
  }
  const gap = probe(() => 60).filter((f) => f.ms < 500 || f.ms >= 2000)
  expect(vocalReport(gap, 2, 60, 0, 5000, 25)?.voiced).toBe(3490)
})
test('short endpoints and isolated transients do not set the comfortable range or onset', () => {
  const r = vocalReport(
    probe((t) =>
      t < 100 ? (t === 10 ? 70 : null) : t < 400 ? 57 : t < 3000 ? 60 : t < 4700 ? 62 : 65,
    ),
    0,
    57,
    0,
    5000,
    25,
  )!
  expect([r.low, r.high]).toEqual([57, 65])
  expect(r.comfortable).toEqual([60, 62])
  expect(r.onset).toBe(100)
  expect(r.onsetCents).toBe(0)
  expect(
    vocalReport(
      probe(() => 60.4),
      2,
      60,
      0,
      5000,
      25,
    )?.onsetCents,
  ).toBe(40)
})
