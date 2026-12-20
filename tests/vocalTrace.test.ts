import { expect, it } from 'vitest'
import { VocalTrace, traceY } from '../src/learning/vocalTrace'

it('centers in-tune singing and clamps only the drawing at one semitone', () => {
  expect(traceY(0)).toBe(16)
  expect(traceY(50)).toBe(9.5)
  expect(traceY(-50)).toBe(22.5)
  expect(traceY(1200)).toBe(traceY(100))
  expect(traceY(-1200)).toBe(traceY(-100))
})

it('leaves silence, missing frames, rests and target changes disconnected', () => {
  const trace = new VocalTrace()
  trace.push(0, 0, 60)
  expect(trace.push(30, 20, 60).path).toMatch(/^M.+L/)
  expect(trace.push(45, null, 60).y).toBeNull()
  expect(trace.push(60, 0, 60).path.match(/M/g)).toHaveLength(2)
  expect(trace.push(220, -10, 60).path.match(/M/g)).toHaveLength(3)
  expect(trace.push(240, 10, 62).path.match(/M/g)).toHaveLength(4)
  expect(trace.push(250, 10, null).y).toBeNull()
  expect(trace.push(270, 0, 62).path.match(/M/g)).toHaveLength(5)
})

it('keeps a two-second window even through silence and starts a fresh path after pruning', () => {
  const trace = new VocalTrace()
  trace.push(0, 10, 60)
  trace.push(100, 0, 60)
  expect(trace.push(2000, null, null).path).toBe('M3.0 14.7L10.7 16.0')
  expect(trace.push(2001, null, null).path).toMatch(/^M[^L]+$/)
  expect(trace.push(2101, null, null)).toEqual({ path: '', y: null })
  expect(trace.push(2180, -5, 60).path).toMatch(/^M157.0 /)
})
