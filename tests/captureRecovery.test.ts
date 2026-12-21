import { expect, test, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { nextReed, reviewBatch } from '../src/capture/batch'
import { Monitor, type Meter } from '../src/capture/monitor'
import { nativeCapture } from '../src/capture/native'
import { analyze, minimumFrames } from '../src/capture/process'
import { retryFiltered, removeRumble } from '../src/capture/rumble'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

const rate = 48000
const hz = 440

function sample(hum = 0.08, signal = 0.1) {
  return Float32Array.from({ length: 4 * rate }, (_, i) => {
    const t = (i * 2 * Math.PI) / rate
    return hum * Math.sin(50 * t) + (i >= rate && i < 3.3 * rate ? signal * Math.sin(t * hz) : 0)
  })
}

test('rechecking low-frequency interference never changes the original or relaxes acceptance', () => {
  const raw = sample()
  const before = raw.slice()
  expect(analyze(raw, rate, hz).take).toBeUndefined()
  const recover = retryFiltered(raw, rate, hz)
  expect(recover?.result.take?.hz).toBeCloseTo(hz, 0)
  expect(raw.every((v, i) => v === before[i])).toBe(true)
  expect(retryFiltered(raw, rate, 392)).toBeUndefined()
  expect(retryFiltered(sample(0.08, 0), rate, hz)).toBeUndefined()
  expect(retryFiltered(sample(0), rate, hz)).toBeUndefined()
  raw.fill(1, rate, rate + 300)
  expect(retryFiltered(raw, rate, hz)).toBeUndefined()
})

test('streaming input and offline analysis share the same filter, including after restart', () => {
  const original = sample()
  const filtered = removeRumble(original, rate)
  const seen: Meter[] = []
  const monitor = new Monitor(hz, 0, false, (m) => seen.push(m), true)
  for (const block of [2048, 3072]) {
    monitor.reset()
    const raw = original.slice()
    for (let i = 0; i < raw.length; i += block) {
      monitor.condition(raw.subarray(i, i + block), rate)
      monitor.inspect(raw.subarray(0, i + block), rate)
    }
    expect(raw.every((v, i) => v === filtered[i])).toBe(true)
    expect(seen.at(-1)?.released).toBe(true)
    expect(seen.some((m) => m.voiced && m.held >= 2)).toBe(true)
    expect(seen.at(-1)?.noise).toBe(analyze(raw, rate, hz).noise)
    seen.length = 0
  }
})

function nativeSession(
  read: (offset: number, controller: AbortController) => number[] | Promise<number[]>,
) {
  const controller = new AbortController()
  vi.mocked(invoke)
    .mockReset()
    .mockImplementation(async (cmd, args) => {
      if (cmd === 'capture_permission') return 1
      if (cmd === 'capture_read')
        return [await read((args as { offset: number }).offset, controller), false]
    })
  return nativeCapture(controller.signal, () => {}, 7, 'test', new Monitor(hz, 0, false, () => {}))
}

function pcm(raw: Float32Array, offset: number, size = 3072) {
  return Array.from(raw.subarray(offset, offset + size), (v) => Math.round(v * 32768))
}

function lateDisconnect(limit: number, cancel = false) {
  const raw = sample(0).subarray(0, limit)
  return nativeSession((offset, controller) => {
    if (offset >= limit) {
      if (cancel) controller.abort()
      throw Error('录制已结束。')
    }
    return pcm(raw, offset)
  })
}

test('a rejected native read preserves only continuous samples, but never resurrects a cancellation', async () => {
  const result = await lateDisconnect(3 * rate)
  expect(result.data.length).toBe(3 * rate)
  expect(result.endReason).toMatch(/中断/)
  expect(analyze(result.data, rate, hz).take?.hz).toBeCloseTo(hz, 0)
  expect(vi.mocked(invoke).mock.calls.at(-1)?.[0]).toBe('capture_close')
  await expect(lateDisconnect(minimumFrames(rate) - 1)).rejects.toThrow('录制已结束')
  await expect(lateDisconnect(3 * rate, true)).rejects.toMatchObject({ name: 'AbortError' })
})

test.each([false, true])(
  'a delayed empty native read must be confirmed before declaring a stall (stopped=%s)',
  async (stopped) => {
    vi.useFakeTimers()
    try {
      const raw = sample(0)
      let stale = true
      const result = nativeSession(async (offset) => {
        if (offset === 16 * 3072 && (stale || stopped)) {
          if (stale) await new Promise((resolve) => setTimeout(resolve, 2100))
          stale = false
          return []
        }
        return pcm(raw, offset)
      })
      const check = stopped
        ? expect(result).rejects.toThrow(/停止传送数据/)
        : expect(result).resolves.toMatchObject({ endReason: '' })
      await Promise.all([check, vi.runAllTimersAsync()])
      expect(vi.mocked(invoke).mock.calls.at(-1)?.[0]).toBe('capture_close')
    } finally {
      vi.useRealTimers()
    }
  },
)

test('batched native reads preserve short rests and wait for the same sustained note', async () => {
  // Eight short bursts in the second half of successive 8192-frame reads,
  // followed by a rest and the actual note at 3 s.
  const raw = Float32Array.from({ length: 6 * rate }, (_, i) => {
    const burst = i >= 6 * 8192 && i < 14 * 8192 && i % 8192 >= 4096
    const held = i >= 3 * rate && i < 5 * rate
    return burst || held ? 0.1 * Math.sin((2 * Math.PI * i * hz) / rate) : 0
  })
  const single = await nativeSession((offset) => pcm(raw, offset, 2048))
  const batched = await nativeSession((offset) => pcm(raw, offset, 8192))
  expect(batched.data.length).toBe(single.data.length)
  expect(analyze(batched.data, rate, hz).take?.hz).toBeCloseTo(hz, 0)
})

test('batch confirmation accounts for existing variations and allows selecting the retained file', () => {
  const pending = [0, 0, 1, 2].map((key, i) => ({
    name: i + '.wav',
    entry: { key, rate, hz, loop: 1, pcm: new Int16Array([i, 0]) },
  }))
  const counts = new Map([
    [0, 3],
    [1, 4],
  ])
  const conflict = reviewBatch(pending, counts, new Set())
  expect(conflict.conflicts).toEqual([1, 2])
  expect(conflict.entries).toEqual([])
  const adjusted = reviewBatch(pending, counts, new Set([0, 2]))
  expect(adjusted.total).toBe(2)
  expect(adjusted.entries.map((entry) => entry.pcm[0])).toEqual([1, 3])
  expect(counts.get(0)).toBe(3)
})

test('next missing reed cycles all gaps, with priority positions first and skips saved slots', () => {
  const cells = Array.from({ length: 48 }, (_, i) => ({
    i,
    filled: i === 8,
    priority: [8, 30, 37, 46].includes(i),
  }))
  const order: number[] = []
  let current = 0
  for (let i = 0; i < 47; i++) {
    current = nextReed(cells, current)!.i
    order.push(current)
  }
  expect(order.slice(0, 3)).toEqual([30, 37, 46])
  expect(order.at(-1)).toBe(0)
  expect(new Set(order).size).toBe(47)
  expect(order.includes(8)).toBe(false)
  cells.forEach((c) => (c.filled = c.i !== 9))
  expect(nextReed(cells, 9)).toBeUndefined()
  expect(nextReed(cells, 0)?.i).toBe(9)
})
