import { expect, test, vi } from 'vitest'
import { analyze, rms, minimumFrames } from '../src/capture/process'
import { spectrum, applyGain, Monitor, calibrate, type Meter } from '../src/capture/monitor'
import { clean, edit, bounds, editable } from '../src/capture/editor'
import { pack, unpack } from '../src/capture/bank'
import { nativeCapture } from '../src/capture/native'
import { invoke } from '@tauri-apps/api/core'
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
const hz = 440
function fixture(rate = 48000, from = 0.98, to = 2.74, noise = 0.001) {
  let seed = 7
  return Float32Array.from({ length: rate * 6 }, (_, i) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return (
      noise * (seed / 2 ** 32 - 0.5) * Math.sqrt(12) +
      (i / rate >= from && i / rate < to ? 0.12 * Math.sin((2 * Math.PI * i * hz) / rate) : 0)
    )
  })
}
test.each([44100, 48000])('input calibration and spectral peak at %i', (rate) => {
  const data = fixture(rate)
  const result = calibrate(data.subarray(0, rate * 3), rate)
  expect(result.noise).toBeCloseTo(-60, 0)
  expect(result.gain).toBeGreaterThan(0)
  expect(result.contrast).toBeGreaterThan(30)
  expect(result.error).toBe('')
  const bands = spectrum(data.subarray(rate, rate + 2048), rate)
  expect(bands.indexOf(Math.max(...bands))).toBe(2)
  const clipped = fixture(rate)
  clipped.fill(1, rate, rate + 300)
  expect(calibrate(clipped, rate).error).toMatch(/削波/)
  expect(analyze(applyGain(clipped, -12), rate, hz).error).toMatch(/削波/)
  expect(calibrate(new Float32Array(rate * 3), rate).error).toMatch(/持续/)
  expect(calibrate(fixture(rate, 0.98, 3, 0.08), rate).error).toMatch(/底噪/)
})
test.each([44100, 48000])('auto stop after release and extend for late onset at %i', (rate) => {
  const states: Meter[] = []
  const m = new Monitor(hz, 0, false, (x) => states.push(x))
  function feed(data: Float32Array) {
    m.reset()
    for (let i = 2048; i < data.length; i += 2048)
      if (m.inspect(data.subarray(0, i), rate)) return i / rate
    return 6
  }
  const end = feed(fixture(rate))
  expect(end).toBeGreaterThan(3)
  expect(end).toBeLessThan(3.3)
  expect(states.find((s) => s.voiced && s.onset !== null)?.hz).toBeCloseTo(hz, 0)
  expect(states.at(-1)?.onset).toBeCloseTo(1, 1)
  expect(feed(fixture(rate, 3, 5.4))).toBeGreaterThan(5.4)
  expect(feed(fixture(rate, 0.95, 1.2))).toBe(6)
  const retry = fixture(rate, 2.9, 5.2)
  retry.set(fixture(rate, 0.95, 1.2).subarray(0, rate * 2))
  expect(feed(retry)).toBeGreaterThan(5.2)
  expect(feed(new Float32Array(rate * 6))).toBe(6)
  expect(states.at(-1)?.onset).toBeNull()
})
test('find a steady late region instead of taking a longer unstable attack', () => {
  const rate = 48000
  const raw = fixture(rate, 3.5, 5.55)
  for (let i = rate; i < 3.25 * rate; i++) {
    const f = Math.floor(i / 12000) % 2 ? hz * 1.022 : hz * 0.98
    raw[i] += 0.12 * Math.sin((2 * Math.PI * i * f) / rate)
  }
  const report = analyze(raw, rate, hz)
  expect(report.take?.hz).toBeCloseTo(hz, 0)
  expect(report.region!.start / rate).toBeGreaterThan(3.45)
  expect(report.region!.end / rate).toBeLessThan(5.7)
})
test('noise attenuation leaves the pitch and phase continuous, and does not touch the original', () => {
  const rate = 48000,
    raw = fixture(rate, 1, 4, 0.009)
  const src = raw.slice(rate, rate * 3)
  const before = src.slice()
  const out = clean(src, raw.subarray(0, rate * 0.6))
  const error = (v: Float32Array) =>
    rms(v.map((x, i) => x - 0.12 * Math.sin((2 * Math.PI * i * hz) / rate)))
  expect(error(out)).toBeLessThan(error(src) * 0.9)
  expect(src.every((v, i) => v === before[i])).toBe(true)
  const silent = clean(src, new Float32Array(4800))
  expect(error(silent)).toBeCloseTo(error(src), 6)
})
test('crop start, end and loop are sample-accurate and survive export and import', async () => {
  const t = analyze(fixture(48000, 1, 4), 48000, hz).take!
  const source = editable(t)
  const cut = { start: 3200, end: t.pcm.length - 501, loop: 28000 }
  const result = edit(source, cut)
  expect(result.pcm.length).toBe(cut.end - cut.start)
  expect(result.loop).toBe(cut.loop - cut.start)
  expect(result.pcm.at(-1)).toBe(result.pcm[result.loop - 1])
  expect(() => edit(source, { ...bounds(t), loop: 0 })).toThrow()
  expect(() => edit(source, { ...bounds(t), end: 5000 })).toThrow()
  const entry = { ...result, key: 14 }
  const { entries } = await unpack(
    pack({ id: 'bank', name: 'studio', topD: false, slots: [14] }, [entry]),
  )
  expect(entries[0].loop).toBe(result.loop)
})
test('native permission denial never starts a queue', async () => {
  const calls = vi.mocked(invoke)
  calls.mockReset().mockResolvedValue(undefined).mockResolvedValueOnce(-1)
  const monitor = new Monitor(hz, 0, false, () => {})
  await expect(
    nativeCapture(new AbortController().signal, () => {}, 0, '', monitor),
  ).rejects.toMatchObject({ name: 'NotAllowedError' })
  expect(calls.mock.calls.map((c) => c[0])).toEqual(['capture_permission', 'capture_close'])
})
test('native partial input is drained on interruption, never padded', async () => {
  const calls = vi.mocked(invoke)
  const raw = fixture(48000, 1, 4)
  const until = minimumFrames(48000) + 32000
  calls.mockReset().mockImplementation(async (cmd, args) => {
    if (cmd === 'capture_permission') return 1
    if (cmd === 'capture_read') {
      const i = (args as { offset: number }).offset
      return [
        Array.from(raw.subarray(i, Math.min(i + 2048, until)), (x) => Math.round(x * 32768)),
        true,
      ]
    }
  })
  const input = await nativeCapture(
    new AbortController().signal,
    () => {},
    34,
    'native',
    new Monitor(hz, 0, false, () => {}),
  )
  expect(input.data.length).toBe(until)
  expect(input.endReason).toContain('不连续')
  expect(analyze(input.data, input.rate, hz).take).toBeDefined()
  expect(calls.mock.calls.at(-1)?.[0]).toBe('capture_close')
})
