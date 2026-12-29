import { test, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { analyze, length } from '../src/capture/process'
import { layers, pack, unpack, slot, selectSlot } from '../src/capture/bank'
import { position } from '../src/learning/harpDrills'
import { harp, reference } from '../src/music'
const rate = 44100
const hz = reference(60, 440)
function probe(f = hz, amplitude = 0.1) {
  const data = new Float32Array(rate * length)
  for (let i = rate; i < rate * 3.8; i++) data[i] = Math.sin((2 * Math.PI * f * i) / rate) * amplitude
  return data
}
const result = analyze(probe(), rate, hz)
test('trim, measured root, gain, phase matched loop and sustained region', () => {
  const t = result.take!
  expect(t.hz).toBeCloseTo(hz, 0)
  expect(t.pcm.length / rate).toBeLessThan(2.31)
  expect(t.pcm[0]).toBe(0)
  expect(t.pcm.subarray(0, rate * 0.015).some((v) => Math.abs(v) > 100)).toBe(true)
  expect(t.pcm.at(-1)).toBe(t.pcm[t.loop - 1])
  expect(t.loop / rate).toBeGreaterThan(0.3)
  expect(result.seconds).toBeGreaterThan(2.5)
})
test('reject noise, wrong pitch, clipped, interrupted and unstable signals', () => {
  expect(analyze(probe(440), rate, hz).error).toContain('音高')
  expect(analyze(probe(hz, 1), rate, hz).error).toContain('削波')
  expect(analyze(probe(hz, 0), rate, hz).error).toContain('单音')
  const a = probe()
  a.fill(0.02, 0, rate / 2)
  expect(analyze(a, rate, hz).error).toContain('底噪')
  expect(analyze(a.subarray(0, rate), rate, hz).error).toContain('中断')
  const split = probe()
  split.fill(0, rate * 2, rate * 3)
  expect(analyze(split, rate, hz).error).toContain('过短')
  const wavering = probe()
  wavering.set(probe(hz * 1.024).slice(2 * rate), 2 * rate)
  expect(analyze(wavering, rate, hz).error).toContain('波动')
})
test('each fingering and layer is distinct and the last reed must match the pitch', () => {
  for (const topD of [true, false]) {
    const bank = { id: '1', name: 'A', topD, slots: Array.from({ length: 144 }, (_, i) => i) }
    for (let i = 0; i < 48; i++) {
      const r = position(i)
      for (const l of layers)
        expect(selectSlot(bank, reference(harp(r, topD), 432), l, r)).toBe(slot(r, l))
    }
    expect(selectSlot(bank, reference(topD ? 96 : 98, 440), 'normal', position(47))).toBeUndefined()
    const partial = { ...bank, slots: [3] }
    expect(selectSlot(partial, reference(72, 440), 'accent', position(3))).toBe(3)
    expect(selectSlot(partial, reference(72, 440), 'normal', position(4))).toBeUndefined()
  }
})
test('reject invalid imports, allow lossless processed take round trip', async () => {
  const b = { id: 'a', topD: false, name: 'one', slots: [0] }
  const entry = { ...result.take!, key: 0 }
  const text = pack(b, [entry])
  expect(JSON.parse(text).format).toBe('ScoreAlong.Harp')
  const legacy = await unpack(text.replace('ScoreAlong.Harp', 'MusicStudio.Harp'))
  expect(legacy.entries[0].pcm.every((x, i) => x === entry.pcm[i])).toBe(true)
  const restored = await unpack(text)
  expect(restored.entries[0].pcm.every((x, i) => x === entry.pcm[i])).toBe(true)
  for (const s of [
    text.replace('ScoreAlong.Harp', 'Unknown.Harp'),
    text.replace('ScoreAlong.Harp', 'MusicStudio.Harp').replace('"version":1', '"version":2'),
    pack(b, [entry, entry]),
    pack(b, [{ ...entry, key: 1 }]),
    pack(b, [{ ...entry, loop: 5 }]),
    '{}',
    pack(b, [{ ...entry, pcm: new Int16Array(rate * 2) }]),
  ])
    await expect(unpack(s)).rejects.toThrow()
})
test('real bundled reed attacks and high register can be sampled and reimported', async () => {
  for (const [m, key] of [
    [60, 0],
    [64, 1],
    [84, 7],
    [91, 10],
    [96, 11],
  ]) {
    const raw = readFileSync('public/samples/harmonica-' + m + '-normal.wav')
    const data = new Float32Array(rate * length)
    data.set(
      Float32Array.from(
        new Int16Array(raw.buffer, raw.byteOffset + 44, (raw.length - 44) / 2),
        (v) => v / 32768,
      ),
      rate,
    )
    const report = analyze(data, rate, reference(m, 440))
    expect(report.error, m + ' ' + report.error).toBeUndefined()
    await unpack(pack({ id: '1', name: 'test', topD: false, slots: [key] }, [{ ...report.take!, key }]))
  }
})
test('all 48 positions can be acquired and restored at 48 kHz, including D7', async () => {
  const entries = []
  for (let key = 0; key < 48; key++) {
    const f = reference(harp(position(key), true), 442)
    const data = new Float32Array(48000 * 4)
    for (let i = 48000; i < 3.6 * 48000; i++) data[i] = Math.sin((2 * Math.PI * f * i) / 48000) * 0.1
    const result = analyze(data, 48000, f)
    expect(result.error, 'cell ' + key).toBeUndefined()
    entries.push({ ...result.take!, key })
  }
  const b = { id: '48', name: 'D7', topD: true, slots: entries.map((e) => e.key) }
  const restored = await unpack(pack(b, entries))
  expect(restored.entries.length).toBe(48)
}, 12000)
import { cycle } from '../src/capture/library'
import { groupReeds, parseSlot, readReed } from '../src/capture/batch'
test('batch mappings, physical slot checks and variation export', async () => {
  expect(parseSlot('01-吹-松-輕柔.wav')).toEqual(parseSlot('01-blow-out-soft.wav'))
  for (const layer of layers)
    for (let i = 0; i < 48; i++) {
      const r = position(i)
      expect(
        parseSlot(
          r.hole + '-' + (r.draw ? '吸' : '吹') + '-' + (r.slide ? '按' : '松') + '-' + layer + '.wav',
        ).key,
      ).toEqual(slot(r, layer))
    }
  const first = await readReed('01-blow-out-normal-1.wav', probe(), rate, false, 440)
  const next = await readReed('01-blow-out-normal-2.wav', probe(hz + 1), rate, false, 440)
  const packed = pack({ id: 'r', name: 'r', topD: false, slots: [0] }, groupReeds([first, next]))
  const r = (await unpack(packed)).entries[0]
  expect([cycle('r', r).hz, cycle('r', r).hz, cycle('r', r).hz]).toEqual([first.hz, next.hz, first.hz])
  expect(() => groupReeds(Array(5).fill(first))).toThrow()
  await expect(readReed('12-draw-in-normal.wav', probe(), rate, true, 440)).rejects.toThrow()
})
