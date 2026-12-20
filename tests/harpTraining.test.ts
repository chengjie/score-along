import { describe, it, expect } from 'vitest'
import {
  plan,
  defaults,
  courses,
  courseIds,
  options,
  configOf,
  radar,
  readConfig,
  trainingDetail,
  type Course,
  type Plan,
} from '../src/learning/harpTraining'
import { assess, makeRecord, type Frame } from '../src/learning/harpAnalysis'
import { cell } from '../src/learning/harpDrills'
import { reviewKey, progress } from '../src/learning/progress'
import { harp, reference } from '../src/music'
const settings = { a4: 442, tolerance: 25, topD: false }
const task = (skill: Course, variant = 0, start = 4) =>
  plan({ ...defaults, skill, variant, start, bpm: 60 }, settings)
function signal(p: Plan, late = 0) {
  const frames: Frame[] = []
  for (let ms = -500; ms <= p.duration + 20; ms += 10) {
    const step = p.steps.find((s) => ms - late >= s.start && ms - late < s.soundEnd)
    const change = p.skill === 'train-breath' ? ([0, 1, -1][p.variant] * 8 * ms) / p.duration : 0
    frames.push({
      ms,
      db: step ? -27 + change : -100,
      signal: step ? 'voiced' : 'quiet',
      hz: step ? reference(step.midi, p.a4) : null,
    })
  }
  return frames
}
describe('12 孔系统训练', () => {
  for (const skill of courseIds) {
    it(skill + ' covers both endings and every selectable starting route', () => {
      for (const topD of [false, true])
        for (const zone of [0, 1, 2]) {
          courses[skill][1].forEach((_, variant) => {
            const routes = options(skill, zone, variant)
            expect(routes.length).toBeGreaterThan(0)
            for (const r of routes) {
              const c = { skill, zone, variant, bpm: 120, start: cell(r) }
              const p = plan(c, { ...settings, topD })
              expect(p.steps[0].reed).toEqual(r)
              for (const s of p.steps) {
                expect(Math.floor((s.reed.hole - 1) / 4)).toBe(zone)
                expect(s.midi).toBe(harp(s.reed, topD))
              }
              const analysis = assess(p, signal(p)).result!
              expect(analysis.score).toBeGreaterThan(90)
              const row = makeRecord(p, analysis, 75)
              expect(configOf(row)).toEqual(c)
              expect(trainingDetail(row)).toContain('120 BPM')
              expect(plan(configOf(row), { ...settings, topD }).steps).toEqual(p.steps)
            }
          })
        }
    })
  }
  it('alternates directions, slide and hole offsets independently', () => {
    expect(task('train-air').steps.map((s) => s.reed.draw)).toEqual([false, true, false, true])
    expect(task('train-slide', 0, 40).steps.map((s) => s.midi)).toEqual([75, 74, 75, 74, 75, 74])
    for (const v of [0, 1, 2])
      expect(task('train-move', v).steps.map((s) => s.reed.hole)).toEqual([5, 6 + v, 5, 6 + v])
    expect(task('train-zone', 4).steps.map((s) => cell(s.reed))).toEqual([4, 16, 5, 17, 6, 18, 7, 19])
    expect(task('train-beat', 1).steps[1].start).toBe(2000)
  })
  it('maps C scales and interval sizes exactly', () => {
    const offsets = (skill: Course, v: number) => task(skill, v).steps.map((s) => s.midi - 72)
    expect(offsets('train-scale', 0)).toEqual([0, 2, 4, 5, 7, 9, 11, 12])
    expect(offsets('train-scale', 1)).toEqual([0, 2, 3, 5, 7, 8, 10, 12])
    expect(offsets('train-scale', 2)).toEqual(Array.from({ length: 13 }, (_, i) => i))
    expect([0, 1, 2, 3, 4].map((v) => offsets('train-interval', v)[1])).toEqual([2, 4, 5, 7, 12])
  })
  it('scores late changes and wrong pitch separately', () => {
    const p = task('train-air')
    const late = assess(p, signal(p, 260)).result!
    expect(late.rhythm).toBeLessThan(30)
    expect(late.steps[1].onset).toBe(260)
    expect(late.score).toBeLessThan(75)
    const early = assess(p, signal(p, -230)).result!
    expect(early.steps[2].onset).toBe(-230)
    const out = assess(
      p,
      signal(p).map((f) => ({ ...f, hz: f.hz && f.hz * 2 ** (25.3 / 1200) })),
    ).result!
    expect(out.pitch).toBe(0)
    expect(out.score).toBeLessThan(75)
  })
  it('does not award lost time, reference, insufficient signal or held tongue attacks', () => {
    const p = task('train-art')
    const frames = signal(p)
    expect(
      assess(
        p,
        frames.filter((f) => f.ms > 1600),
      ).error,
    ).toMatch(/不连续/)
    expect(
      assess(
        p,
        frames.map((f) => ({ ...f, signal: 'reference' })),
      ).error,
    ).toBeTruthy()
    expect(
      assess(
        p,
        frames.map((f) => ({ ...f, hz: null })),
      ).error,
    ).toMatch(/40%/)
    const gap = assess(
      p,
      frames.filter((f) => f.ms <= 0 || f.ms >= 240),
    ).result!
    expect(gap.voicedMs).toBeLessThan(2800)
    const steady = assess(
      p,
      frames.map((f) => ({ ...f, hz: reference(72, p.a4), signal: 'voiced' })),
    ).result!
    expect(steady.rhythm).toBe(0)
    expect(steady.score).toBeLessThan(75)
    const smooth = task('train-art', 1)
    const broken = assess(
      smooth,
      signal(smooth).map((f) => (f.ms % 1000 > 800 ? { ...f, signal: 'quiet', hz: null } : f)),
    ).result!
    expect(broken.score).toBeLessThan(75)
    const vib = task('train-art', 2)
    expect(assess(vib, signal(vib)).result?.stable).toBeNull()
  })
  it('distinguishes steady, rising, falling and interrupted breath', () => {
    const rise = task('train-breath', 1),
      fall = task('train-breath', 2),
      even = task('train-breath')
    const measure = (p: Plan, f: Frame[]) => assess(p, f).result!.air!
    expect(measure(rise, signal(rise)).change).toBeGreaterThan(6)
    expect(measure(fall, signal(fall)).change).toBeLessThan(-6)
    expect(measure(even, signal(even)).score).toBeGreaterThan(95)
    expect(assess(rise, signal(even)).result!.score).toBeLessThan(75)
    expect(measure(rise, signal(fall)).score).toBeLessThan(30)
    expect(
      measure(
        even,
        signal(even).map((f) => (f.ms > 3800 ? { ...f, hz: null, signal: 'quiet' } : f)),
      ).score,
    ).toBeLessThan(60)
  })
  it('keeps repeated C5 routes, measured and self-rated reviews separate', () => {
    const a = plan({ ...defaults, zone: 0, start: 3, bpm: 60 }, settings)
    const b = task('train-single')
    const manual = makeRecord(a, null, 100),
      other = makeRecord(b, null, 100)
    expect(manual.target).toBe(other.target)
    expect(reviewKey(manual)).not.toBe(reviewKey(other))
    const real = makeRecord(b, assess(b, signal(b)).result!, 50)
    expect(reviewKey(real)).not.toBe(reviewKey(other))
    expect(real.score).toBeGreaterThan(90)
    const old = [manual, other, real]
    expect(Object.keys(progress(old, Date.now()).stats)).toHaveLength(3)
    expect(() => makeRecord(a, null, null)).toThrow()
    expect(readConfig('bad')).toEqual(defaults)
    expect(readConfig(JSON.stringify({ ...defaults, variant: 7 }))).toEqual(defaults)
  })
  it('only averages the last ten recorded values per axis and leaves missing evidence blank', () => {
    const shift = task('train-move'),
      slide = task('train-slide')
    const rows = [makeRecord(shift, null, 50), makeRecord(slide, null, 75)]
    expect(radar(rows).map((r) => r.score)).toEqual([null, null, null, 50, 75, null])
    for (let i = 0; i < 10; i++) rows.unshift(makeRecord(shift, null, 100))
    expect(radar(rows)[3]).toEqual({ name: '换孔', score: 100, count: 10 })
  })
})
import { transitionReport } from '../src/learning/harpAnalysis'
it('reports slide arrival from observed pitch and measures steady vibrato', () => {
  const p = task('train-slide')
  expect(transitionReport(p, signal(p, 90)).moves[1]).toMatch(/推键音落点 晚 90 ms/)
  const v = task('train-art', 2)
  const frames = signal(v).map((f) => ({
    ...f,
    hz: f.hz ? f.hz * 2 ** ((22 * Math.sin(f.ms * 0.01 * Math.PI)) / 1200) : null,
  }))
  expect(transitionReport(v, frames).osc).toEqual({ rate: 5, amplitude: 22 })
  expect(
    transitionReport(
      v,
      frames.filter((_, i) => i % 20 === 0),
    ).osc,
  ).toBeNull()
})
