import { it, expect } from 'vitest'
import {
  sameScoringContext,
  WaitCoach,
  rampStep,
  rampStart,
  practiceTempo,
} from '../src/learning/coach'
import { Follower, compare } from '../src/learning/follow'
import { critique } from '../src/learning/critique'
const steps = [0, 1].map((start) => ({
  bar: '1',
  midi: 69,
  start,
  length: 1,
  unit: 1,
  offset: start,
  name: 'A4',
  slur: '',
  tieIn: false,
  tieOut: false,
}))
it('wait mode ignores lost frames and requires rearticulation', () => {
  const w = new WaitCoach(steps, 0, 1, 25)
  for (const t of [1, 1000, 1040]) w.push(t, 69)
  expect(w.at).toBe(0)
  for (let t = 1060; t < 1800; t += 20) w.push(t, 69)
  expect(w.at).toBe(1)
  w.push(1800, null)
  for (let t = 1820; t < 2100; t += 20) w.push(t, 69)
  expect(w.current).toBeUndefined()
})
it('detects a second onset and offers contextual remediation', () => {
  const f = new Follower(steps, 0, 1, 60, 440)
  for (let i = 0; i < 2000; i += 20) f.push(i, 440, i === 980 ? -58 : -20)
  expect(f.sounds.length).toBe(2)
  const { notes } = compare(steps, 0, 1, 60, 25, f.sounds.slice(0, 1))
  const result = critique(steps, notes, {
    source: 'live',
    bpm: 60,
    tolerance: 25,
    instrument: 'harmonica',
  })
  expect(result.title).toContain('漏音')
  expect(result.suggestion).toContain('重新起音')
  expect(result.focus?.index).toBe(1)
})

it('默认从原速六成起练，速度限制在 30 到 200 BPM', () => {
  expect([30, 48, 72, 80, 100, 200].map(rampStart)).toEqual([30, 30, 43, 48, 60, 120])
  expect(practiceTempo(205)).toBe(200)
  expect(practiceTempo(28)).toBe(30)
  expect(practiceTempo(90.9)).toBe(91)
  expect(practiceTempo(NaN, 73)).toBe(73)
})

it('连续三次 85 分加 5 BPM，封顶后仍需在目标速度达标', () => {
  const first = rampStep(0, 85, 60, 100)
  const second = rampStep(first.streak, 98, 60, 100)
  expect(first).toEqual({ streak: 1, next: 60, complete: false })
  expect(second).toEqual({ streak: 2, next: 60, complete: false })
  expect(rampStep(second.streak, 100, 60, 100)).toEqual({ streak: 3, next: 65, complete: false })
  expect(rampStep(2, 100, 60, 62)).toEqual({ streak: 3, next: 62, complete: false })
  expect(rampStep(2, 85, 60, 60)).toEqual({ streak: 3, next: 60, complete: true })
  expect(rampStep(3, 100, 60, 60).streak).toBe(3)
  expect(rampStep(2, 100, 60, 55).next).toBe(60)
  for (const invalid of [84, NaN, 101]) {
    expect(rampStep(2, invalid, 60, 100)).toEqual({ streak: 0, next: 60, complete: false })
  }
})

it('提速仅适用于本次的同谱、同选段、同速度、同演奏条件', () => {
  const active = {
    sheet: 'a',
    instrument: 'harmonica',
    left: 0,
    right: 1,
    bpm: 60,
    a4: 440,
    tolerance: 25,
  }
  expect(sameScoringContext(active, { ...active })).toBe(true)
  for (const change of [
    { sheet: 'b' },
    { instrument: 'voice' },
    { left: 1 },
    { right: 0 },
    { bpm: 61 },
    { a4: 442 },
    { tolerance: 30 },
  ]) {
    expect(sameScoringContext(active, { ...active, ...change })).toBe(false)
  }
})
