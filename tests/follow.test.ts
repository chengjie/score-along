import { test, expect } from 'vitest'
import { Follower, compare, hasShortNotes, targets } from '../src/learning/follow'
import { makeSteps } from '../src/learning/phrasing'
import type { Step } from '../src/learning/score'
import { reference } from '../src/music'
const steps = [60, 62, null, 64, 64, 67].map(
  (midi, i) =>
    ({
      midi,
      start: i,
      length: 1,
      bar: String(1 + Math.floor(i / 4)),
      offset: i % 4,
      tieIn: i === 4,
      tieOut: i === 3,
    }) as Step,
)
const hit = (midi: number, begin: number, ms = 1000) => ({ midi, begin, end: begin + ms, ms })
test('compares pitch and signed timing, missing notes, rests, extras and bar scores', () => {
  const r = compare(steps, 0, 5, 60, 25, [
    hit(60, -200),
    hit(63, 1230, 400),
    hit(67, 2000),
    hit(64, 3000, 2000),
  ])
  expect(r.notes.map((n) => n.issues)).toEqual([
    ['抢拍'],
    ['错音', '拖拍', '时值短'],
    ['多奏'],
    [],
    [],
    ['漏音'],
  ])
  expect(r.bars.map((b) => b.left)).toEqual([0, 4])
  expect(r.bars[1].score).toBe(50)
})
test('ties combine, including a partial selection beginning on a continuation', () => {
  expect(targets(steps, 0, 5, 60).map((g) => g.end - g.begin)).toEqual([1000, 1000, 2000, 1000])
  expect(targets(steps, 4, 5, 120)[0].begin).toBe(0)
  expect(
    compare(steps, 0, 5, 60, 25, [hit(60, 0), hit(62, 1000), hit(64, 3000, 2000), hit(67, 5000)]).score,
  ).toBe(100)
})
test('matches performed position, rejects spikes and does not count gaps', () => {
  const f = new Follower(steps, 0, 5, 60, 442)
  for (let t = 0; t < 2100; t += 10) {
    if (t >= 500 && t < 950) continue
    f.push(t, reference(t < 1000 ? 60 : 62, 442))
  }
  expect(f.sounds.length).toBe(2)
  expect(f.position).toBe(1)
  expect(f.sounds[0].ms).toBe(490)
  expect(f.observed).toBeLessThan(1700)
})
test('extra onset within a note and wrong octave remain visible', () => {
  const r = compare(steps, 0, 1, 60, 25, [hit(60, 0, 500), hit(60, 600, 160), hit(74, 1000)])
  expect(r.notes[0].issues).toContain('多奏')
  expect(r.notes[1].issues).toContain('错音')
})
test('weights an attack once across a tie and excludes silent rests from the average', () => {
  const good = hit(64, 1000, 2000)
  expect(compare(steps, 2, 5, 60, 25, [good]).score).toBe(50)
  expect(compare(steps, 2, 5, 60, 25, [hit(67, 0), good]).score).toBe(33)
  expect(compare(steps, 2, 4, 60, 25, [good, hit(64, 2000)]).score).toBe(65)
  expect(compare(steps, 2, 2, 60, 25, []).bars).toEqual([])
})

test('keeps extras local to each continuation and scores each bar of a partial selection', () => {
  const s = makeSteps(
    Array.from({ length: 7 }, (_, i) => [i === 5 ? null : 69, 1]),
    2,
  )
  for (let i = 1; i < 4; i++) s[i].tieOut = s[i + 1].tieIn = true
  const first = hit(69, 0, 4000)
  const last = hit(69, 5000)
  const r = compare(s, 1, 6, 60, 25, [
    first,
    hit(69, 1100, 100),
    hit(69, 2200, 100),
    hit(69, 2400, 100),
    hit(69, 4400, 100),
    last,
  ])
  expect(r.notes.map((n) => n.index)).toEqual([1, 2, 3, 4, 5, 6])
  expect(r.notes.map((n) => n.issues)).toEqual([[], ['多奏'], ['多奏', '多奏'], [], ['多奏'], []])
  expect(r.notes.map((n) => n.score)).toEqual([100, 65, 30, 100, 0, 100])
  expect(r.bars.map((b) => b.score)).toEqual([100, 30, 50, 100])
  expect(r.score).toBe(43)
  expect([...r.matched.keys()]).toEqual([1, 2, 3, 4, 6])
  expect(r.matched.get(4)).toBe(first)
  expect(r.matched.get(6)).toBe(last)
})

test.each([120, 150, 180])('十六分音符在 %i BPM 下漏掉中间一音，后一音的错音仍应对齐原拍点', (bpm) => {
  const s = makeSteps([
    [60, 0.25],
    [62, 0.25],
    [64, 0.25],
    [67, 0.25],
  ])
  const span = 15000 / bpm
  const r = compare(s, 0, 3, bpm, 25, [
    hit(60, 0, span),
    hit(65, span * 2, span),
    hit(67, span * 3, span),
  ])
  expect(r.notes.map((n) => n.issues)).toEqual([[], ['漏音'], ['错音'], []])
  expect(r.notes[2]).toMatchObject({ cents: 100, delay: 0 })
})

test('相邻两个快速音按时奏反，保留两次起音和各自的音高错误', () => {
  const s = makeSteps([
    [60, 0.25],
    [62, 0.25],
  ])
  const r = compare(s, 0, 1, 150, 25, [hit(62, 0, 100), hit(60, 100, 100)])
  expect(r.notes.map((n) => n.issues)).toEqual([['错音'], ['错音']])
  expect(r.notes.map((n) => n.cents)).toEqual([200, -200])
})

test('相邻同音时值不一，单次起音只匹配较近的目标，不因长音时间窗较宽而偏移', () => {
  const s = makeSteps([
    [60, 0.25],
    [60, 1],
  ])
  const first = compare(s, 0, 1, 120, 25, [hit(60, 40, 85)])
  expect(first.notes.map((n) => n.delay)).toEqual([40, null])
  const last = compare(s, 0, 1, 120, 25, [hit(60, 90, 500)])
  expect(last.notes.map((n) => n.delay)).toEqual([null, -35])
})

test('跨小节长音内一次短暂跳频不应被当成重新起音，跳频区间也不计入时值', () => {
  const f = new Follower(steps, 3, 4, 60, 440)
  for (let t = 0; t <= 2000; t += 20) f.push(t, reference(t === 1000 ? 76 : 64, 440))
  expect(f.sounds).toHaveLength(1)
  expect(f.sounds[0]).toMatchObject({ begin: 0, end: 2000, ms: 1960 })
  expect(compare(steps, 3, 4, 60, 25, f.sounds).score).toBe(100)
})

test('稳定错音或清晰重新起音仍应在延音位置提示多奏', () => {
  for (const stable of [true, false]) {
    const f = new Follower(steps, 3, 4, 60, 440)
    for (let t = 0; t <= 2000; t += 20) {
      const changed = stable && t >= 1000 && t < 1100
      f.push(t, reference(changed ? 67 : 64, 440), !stable && t === 980 ? -60 : -20)
    }
    expect(f.sounds).toHaveLength(stable ? 3 : 2)
    expect(compare(steps, 3, 4, 60, 25, f.sounds).notes[1].issues).toContain('多奏')
  }
})

test('短音判稳只在短音附近生效，混合选段的长音内仍过滤 50 ms 跳频', () => {
  const s = makeSteps([
    [60, 0.25],
    [62, 2],
  ])
  expect(hasShortNotes(targets(s, 0, 1, 180))).toBe(true)
  expect(hasShortNotes(targets(s, 0, 1, 60))).toBe(false)
  expect(hasShortNotes(targets(s, 1, 1, 180))).toBe(false)
  const f = new Follower(s, 0, 1, 180, 440)
  for (let ms = 0; ms < 750; ms += 5) {
    const pitch = ms < 85 ? 60 : ms >= 400 && ms <= 450 ? 74 : 62
    f.push(ms, reference(pitch, 440))
  }
  expect(f.sounds).toHaveLength(2)
  expect(compare(s, 0, 1, 180, 25, f.sounds).score).toBe(100)
})

test('极短音也需要持续音高，单帧及 30 ms 杂音无法单独确认', () => {
  const s = makeSteps([[60, 0.125]])
  const f = new Follower(s, 0, 0, 180, 440)
  f.push(-5, reference(72, 440))
  for (let t = 0; t <= 30; t += 5) f.push(t, reference(60, 440))
  expect(f.sounds).toHaveLength(0)
})
