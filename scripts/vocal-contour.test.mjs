import test from 'node:test'
import assert from 'node:assert/strict'
import { contourMetrics } from './vocal-metrics.mjs'

const value = 61.125
const interval = (start, end, midi = value) => ({ start, end, midi })
const empty = { hits: 0, voiced: 0, falseVoiced: 0, octave: 0 }

test('40 毫秒窗口从 20 毫秒中心开始评分，音符起点计入、终点排除', () => {
  const notes = [interval(0, 0.02, value + 12), interval(0.02, 0.04), interval(0.06, 0.08)]
  const track = [
    [0, value + 12, 1],
    [0.01, value + 12, 1],
    [0.02, value, 1],
    [0.03, value, 1],
    [0.05, value, 1],
    [0.06, value, 1],
    [0.08, value, 1],
  ]
  const result = contourMetrics([value, 0, value], notes, track)
  assert.equal(result.frames, 3)
  assert.equal(result.valid, 2)
  assert.deepEqual(result.note, { ...empty, hits: 2, voiced: 2 })
  assert.deepEqual(result.curve, result.note)
})

test('漏掉的帧仍在分母中，邻帧不补缺，曲线置信度下限含 0.45', () => {
  const result = contourMetrics(
    Array(4).fill(value),
    [interval(0, 0.06)],
    [
      [0.02, value, 0.45],
      [0.03, value, 1],
      [0.05, value, 1],
      [0.06, value, 0.449999],
      [0.08, value + 2, 1],
    ],
  )
  assert.equal(result.valid, 4)
  assert.deepEqual(result.note, { ...empty, hits: 2, voiced: 2 })
  assert.deepEqual(result.curve, { ...empty, hits: 1, voiced: 2 })
})

test('浮点时间舍入不移动边界，偏离中心一毫秒的观测仍视为缺失', () => {
  const labels = new Float64Array(16)
  labels[14] = labels[15] = value
  const time = 0.1 + 0.2
  const result = contourMetrics(
    labels,
    [interval(time, time + 0.02)],
    [
      [time, value, 1],
      [0.319, value, 1],
    ],
  )
  assert.equal(result.valid, 2)
  assert.deepEqual(result.note, { ...empty, hits: 1, voiced: 1 })
  assert.deepEqual(result.curve, result.note)
})

test('无声处的误报与有声处的错八度分开累计，曲线与音符分别计数', () => {
  const result = contourMetrics(
    [0, value, 0, value],
    [interval(0, 0.08, value + 12)],
    [
      [0.02, 0, 0],
      [0.04, value, 1],
      [0.06, value, 1],
      [0.08, value, 1],
    ],
  )
  assert.equal(result.valid, 2)
  assert.deepEqual(result.note, { hits: 0, voiced: 1, falseVoiced: 2, octave: 1 })
  assert.deepEqual(result.curve, { hits: 2, voiced: 2, falseVoiced: 1, octave: 0 })
})

test('两个方向的音高误差与单八度误差均容许 50 音分，保留小数标注', () => {
  for (const sign of [-1, 1]) {
    for (const delta of [0.5, 0.500001, 11.5, 12.5, 12.500001]) {
      const guess = value + sign * delta
      const result = contourMetrics([value], [interval(0, 0.04, guess)], [[0.02, guess, 1]])
      const expected = {
        hits: Number(delta === 0.5),
        voiced: 1,
        falseVoiced: 0,
        octave: Number(delta === 11.5 || delta === 12.5),
      }
      assert.deepEqual(result.note, expected)
      assert.deepEqual(result.curve, expected)
    }
  }
})

test('允许首尾相接的区间，排序不改变调用方数据，拒绝单声部重叠', () => {
  const notes = [interval(0.04, 0.1), interval(0.02, 0.04)]
  const before = structuredClone(notes)
  const result = contourMetrics([value, value, 0, value, 0], notes)
  assert.deepEqual(result.note, { hits: 3, voiced: 3, falseVoiced: 1, octave: 0 })
  assert.deepEqual(notes, before)
  for (const conflict of [interval(0.02, 0.04), interval(0.03, 0.06), interval(0.08, 0.12)]) {
    assert.throws(() => contourMetrics([value], [...notes, conflict]), RangeError)
  }
})

test('空参考、全静音和未提供曲线各自保留原始计数', () => {
  const none = contourMetrics([], [], [])
  assert.equal(none.frames, 0)
  assert.equal(none.valid, 0)
  assert.deepEqual(none.note, empty)
  assert.deepEqual(none.curve, empty)
  const silence = contourMetrics([0, 0], [interval(0, 1)])
  assert.equal(silence.valid, 0)
  assert.deepEqual(silence.note, { ...empty, falseVoiced: 2 })
  assert.equal(silence.curve, undefined)
})

test('拒绝无效参考值、音符音高和时间区间', () => {
  for (const bad of [-0.01, 128, NaN, Infinity, null, '61']) {
    assert.throws(() => contourMetrics([bad], []), RangeError)
    assert.throws(() => contourMetrics([value], [interval(0, 1, bad)]), RangeError)
  }
  for (const bad of [interval(-1, 1), interval(1, 1), interval(0, NaN)]) {
    assert.throws(() => contourMetrics([value], [bad]), RangeError)
  }
})

test('曲线的时间、音高和置信度必须有限，时间不能重复或倒退', () => {
  for (const point of [
    [NaN, value, 1],
    [0.04, Infinity, 1],
    [0.04, value, NaN],
    [0.02, value, 1],
    [0.01, value, 1],
  ]) {
    assert.throws(() => contourMetrics([value], [], [[0.02, value, 1], point]), RangeError)
  }
})
