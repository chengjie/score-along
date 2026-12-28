import { describe, expect, it } from 'vitest'
import { critique } from '../src/learning/critique'
import { compare, type Sound } from '../src/learning/follow'
import { makeSteps } from '../src/learning/phrasing'
import type { Step } from '../src/learning/score'

// Only calibration tones. Vary the timing and tuning, never produce audio.
const single = (midi = 69) => makeSteps([[midi, 1]])
const repeated = (n: number) => makeSteps(Array.from({ length: n }, () => [69, 1]))
const hit = (i: number, cents = 0, delay = 0, ms = 1000): Sound => ({
  begin: i * 1000 + delay,
  end: i * 1000 + delay + ms,
  midi: 69 + cents / 100,
  ms,
})
const live = { bpm: 60, tolerance: 25, source: 'live' } as const
function analyze(steps: Step[], sounds: Sound[], left = 0, right = steps.length - 1) {
  const { notes } = compare(steps, left, right, 60, 25, sounds)
  return critique(steps, notes, live)
}
describe('演奏点评', () => {
  it('counts a tied note as one sound, ignores rests and retains the full sustain for practice', () => {
    const s = makeSteps([
      [null, 3],
      [69, 1],
      [69, 1],
      [null, 3],
    ])
    s[1].tieOut = s[2].tieIn = true
    const good = analyze(s, [hit(3, 0, 0, 2000)])
    expect(good.title).toBe('这个音对得准')
    expect(good.strength).toBeUndefined()
    const short = analyze(s, [hit(3)])
    expect(short.observation).toContain('2000 毫秒')
    expect(short.observation).not.toContain('同类')
    expect(short.focus).toEqual({ left: 0, right: 2, index: 1 })
    expect(short.suggestion).toContain('延音')
    expect(analyze(s, [hit(0)], 2, 3).title).toBe('这个音对得准')
  })
  it('does not reward rests or extrapolate from isolated detections', () => {
    expect(analyze(makeSteps([[null, 4]]), []).check).toBe(true)
    const sparse = analyze(repeated(8), [hit(0)])
    expect(sparse.check).toBe(true)
    expect(sparse.strength).toBeUndefined()
    expect(sparse.observation).toContain('只匹配到 1 个')
    expect(critique([], [], live).check).toBe(true)
  })
  it('highlights the exact repeated bar occurrence and keeps the correction inside a partial selection', () => {
    const s = repeated(8)
    s.forEach((n) => (n.bar = '7'))
    const r = analyze(s, [hit(0), hit(1), hit(2), hit(3, 0, -175), hit(4, 0, -165)], 2, 6)
    expect(r.strength).toContain('连续 3 个音')
    expect(r.observation).toContain('第 7 小节第 2 拍')
    expect(r.observation).toContain('早了 175 毫秒')
    expect(r.observation).toContain('同类情况有 2 处')
    expect(r.focus).toEqual({ left: 4, right: 6, index: 5 })
  })
  it('uses the meter of the current bar and distinguishes a repeated attack from a tie', () => {
    const s = repeated(3)
    s.forEach((n) => {
      n.unit = 0.5
      n.beats = 6
    })
    const result = analyze(s, [hit(0), hit(2)])
    expect(result.observation).toContain('第 3 拍')
    const ending = analyze(s, [hit(0), hit(1), hit(2, 0, 0, 450)])
    expect(ending.observation).toContain('应保持 2 拍')
    expect(ending.suggestion).toContain('数满 2 拍就收音')
    expect(result.suggestion).toContain('重新起音')
  })
  it('locates an extra sound on a written rest, without guessing why', () => {
    const r = analyze(
      makeSteps([
        [69, 1],
        [null, 1],
      ]),
      [hit(0), hit(1, 0, 0, 250)],
    )
    expect(r.focus?.index).toBe(1)
    expect(r.observation).toContain('休止')
    expect(r.observation).not.toContain('气息')
  })
  it('checks the monitor or recording offset before treating a common delay as performer error', () => {
    const s = repeated(4)
    const notes = compare(
      s,
      0,
      3,
      60,
      25,
      [0, 1, 2, 3].map((i) => hit(i, 0, 185 + i)),
    ).notes
    const result = critique(s, notes, live)
    expect(result.check).toBe(true)
    expect(result.observation).toContain('187 毫秒')
    expect(result.suggestion).toContain('延迟')
    expect(critique(s, notes, { ...live, source: 'recording' }).suggestion).toContain('首拍')
    expect(analyze(s, [hit(0), hit(1), hit(2, 0, 190), hit(3)]).observation).toContain('晚了 190 毫秒')
  })
  it('requires a strict offset beyond the limit and agreement on 80% of all targets', () => {
    const s = repeated(5)
    const assess = (delay: number, n: number) =>
      analyze(
        s,
        Array.from({ length: n }, (_, i) => hit(i, 0, delay)),
      )
    for (const direction of [-1, 1]) {
      expect(assess(direction * 145, 4).check).toBeUndefined()
      expect(assess(direction * 146, 4).title).toBe('先检查整段对齐')
      expect(assess(direction * 146, 3).check).toBeUndefined()
    }
  })
  it('breaks a clean run on an extra attack midway through a tie', () => {
    const s = repeated(7)
    s[2].tieOut = s[3].tieIn = true
    const r = analyze(s, [hit(0), hit(1), hit(2, 0, 0, 2000), hit(3), hit(4), hit(5), hit(6)])
    expect(r.strength).toContain('从第 2 小节第 1 拍开始，连续 3 个音')
    expect(r.focus?.index).toBe(3)
  })
  it('distinguishes transposition and octave errors from free-octave singing', () => {
    const s = single()
    const opts = { ...live, instrument: 'voice', register: 'lower', transpose: 2 } as const
    const notes = compare(s, 0, 0, 60, 25, [hit(0, 200)], opts).notes
    const result = critique(s, notes, opts)
    expect(result.observation).toMatch(/B3.*听到的音接近 B4.*偏高约一个八度/)
    const free = { ...opts, register: 'free' } as const
    expect(critique(s, compare(s, 0, 0, 60, 25, [hit(0, 200)], free).notes, free).focus).toBeUndefined()
  })
  it('checks both harmonica endings and does not label inaccessible pitches as missed attacks', () => {
    const inspect = (m: number, topD: boolean) => {
      const s = single(m)
      return critique(s, compare(s, 0, 0, 60, 25, [hit(0, (m - 69) * 100)]).notes, {
        ...live,
        instrument: 'harmonica',
        topD,
      })
    }
    for (const d of [false, true]) {
      expect(inspect(59, d).observation).toContain('超出')
      expect(inspect(60, d).check).toBeUndefined()
      expect(inspect(97, d).check).toBeUndefined()
      expect(!!inspect(98, d).check).toBe(!d)
    }
  })
  it('gives a specific pitch correction, retaining timing evidence', () => {
    const s = repeated(2)
    const n = compare(s, 0, 1, 60, 25, [hit(0, -35), hit(1, -35)]).notes
    const result = critique(s, n, { ...live, instrument: 'harmonica' })
    expect(result.observation).toContain('偏低 35 音分')
    expect(result.strength).toContain('2 个起音')
    expect(result.suggestion).toContain('均匀')
    expect(critique(s, n, { ...live, instrument: 'piano' }).suggestion).toContain('标准音')
  })
})
