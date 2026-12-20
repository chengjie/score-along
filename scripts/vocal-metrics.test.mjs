import test from 'node:test'
import assert from 'node:assert/strict'
import { noteMetrics, separationMetrics } from './vocal-metrics.mjs'

const n = (start = 0, end = 1, midi = 69) => ({ start, end, midi })
const pcm = (...values) => Float32Array.from(values)

test('起音、音高和收音容差均含边界，短音收音至少允许 50 毫秒', () => {
  const reference = [n(1, 2)]
  const good = noteMetrics(reference, [n(1.05, 2.2, 68.5)])
  assert.equal(good.f1, 1)
  assert.equal(good.f1Offset, 1)
  assert.equal(noteMetrics(reference, [n(1.050001, 2)]).tp, 0)
  assert.equal(noteMetrics(reference, [n(1, 2, 69.500001)]).tp, 0)
  assert.equal(noteMetrics(reference, [n(1, 2.200001)]).tpOffset, 0)
  assert.equal(noteMetrics([n(2, 2.1)], [n(2, 2.15)]).tpOffset, 1)
  assert.equal(noteMetrics([n(2, 2.1)], [n(2, 2.150001)]).tpOffset, 0)
})

test('多个参考竞争相同候选时重新匹配，乱序输入保持原样', () => {
  const reference = [n(0.04, 0.1, 69.4), n(0, 0.04)]
  const estimate = [n(0, 0.05, 69.2), n(0.01, 0.05, 68.6)]
  const result = noteMetrics(reference, estimate)
  assert.equal(result.tp, 2)
  assert.equal(result.tpOffset, 2)
  assert.equal(reference[0].start, 0.04)
})

test('包含收音约束时独立求最大匹配，重复候选只命中一次', () => {
  const result = noteMetrics([n(0, 0.5), n(0.04, 1)], [n(0, 1), n(0.04, 0.5)])
  assert.equal(result.f1Offset, 1)
  const duplicate = noteMetrics([n()], [n(), n(), n()])
  assert.equal(duplicate.tp, 1)
  assert.equal(duplicate.precision, 1 / 3)
  assert.equal(duplicate.recall, 1)
  assert.equal(duplicate.f1, 0.5)
  assert.equal(duplicate.predFrames, 100)
})

test('音符时值失配时只降低收音指标，漏检以参考帧为分母', () => {
  const m = noteMetrics([n()], [n(0, 0.25)])
  assert.equal(m.f1, 1)
  assert.equal(m.f1Offset, 0)
  assert.equal(m.framePitch, 0.25)
  assert.equal(m.frameRecall, 0.25)
  assert.equal(m.framePrecision, 1)
})

test('发声覆盖与音高命中分别计数，错八度、漏检和多余发声各自保留', () => {
  const m = noteMetrics([n()], [n(0, 0.5), n(0.5, 0.7, 81.5), n(0.7, 0.8, 55), n(1, 1.2)])
  assert.equal(m.refFrames, 100)
  assert.equal(m.predFrames, 100)
  assert.equal(m.voicedFrames, 80)
  assert.equal(m.pitchFrames, 50)
  assert.equal(m.octaveFrames, 20)
  assert.equal(m.octaveRate, 0.2)
  assert.equal(m.framePitch, 0.5)
  assert.equal(m.frameRecall, 0.8)
  assert.equal(m.framePrecision, 0.8)
  assert.equal(noteMetrics([n()], [n(0, 1, 45)]).octaveRate, 1)
})

test('每 10 毫秒取帧中心，右端点不计，重叠时按最近起音处理', () => {
  const m = noteMetrics([n(0.005, 0.035)], [n(0, 0.04), n(0.015, 0.025, 57)])
  assert.equal(m.refFrames, 3)
  assert.equal(m.predFrames, 4)
  assert.equal(m.octaveFrames, 1)
  assert.equal(m.pitchFrames, 2)
  const separate = noteMetrics([n(0, 0.4), n(0.75, 1)], [n()])
  assert.equal(separate.refFrames, 65)
  assert.equal(separate.framePrecision, 0.65)
})

test('空轨道不计命中且结果可序列化，异常时间和音高明确报错', () => {
  for (const m of [noteMetrics([], []), noteMetrics([n()], []), noteMetrics([], [n()])]) {
    assert.equal(m.f1, 0)
    assert.equal(m.framePitch, 0)
    assert(Object.values(m).every(Number.isFinite))
  }
  for (const bad of [n(1, 1), n(-1, 1), n(0, NaN), n(0, 1, null), n(0, 1, 128)]) {
    assert.throws(() => noteMetrics([bad], []), RangeError)
    assert.throws(() => noteMetrics([], [bad]), RangeError)
  }
})

test('SI-SDR 去除直流和全局增益，提升量等于相对输入的分贝差', () => {
  const reference = pcm(-1, 1, -1, 1)
  const mix = pcm(-2, 0, 0, 2)
  const estimate = pcm(-1.5, 0.5, -0.5, 1.5)
  const a = separationMetrics(reference, estimate, mix, 4)
  assert.equal(a.seconds, 1)
  assert.equal(a.mixSiSdr, 0)
  assert(Math.abs(a.siSdr - 6.020599913) < 1e-8)
  assert.equal(a.siSdri, a.siSdr)
  const b = separationMetrics(reference, pcm(13, 9, 11, 7), mix)
  assert.equal(b.siSdr, a.siSdr)
  assert.equal(b.seconds, 4 / 16000)
  assert.equal(separationMetrics(reference, mix, estimate).siSdri, -a.siSdri)
})

test('投影完全重合与完全正交时限制到有限分贝值，静音不伪造分离质量', () => {
  const valid = pcm(-1, 1, -1, 1)
  const other = pcm(-1, -1, 1, 1)
  const silent = pcm(0, 0, 0, 0)
  assert.equal(separationMetrics(valid, valid, valid).siSdr, 120)
  assert.equal(separationMetrics(valid, other, valid).siSdr, -120)
  assert.equal(separationMetrics(valid, valid, valid).siSdri, 0)
  for (const result of [
    separationMetrics(silent, valid, valid),
    separationMetrics(valid, silent, valid),
    separationMetrics(valid, valid, pcm(3, 3, 3, 3)),
    separationMetrics(pcm(), pcm(), pcm()),
  ])
    assert.equal(result.siSdri, null)
})

test('SI-SDR 拒绝信号长度不匹配、无效采样率和非有限样本', () => {
  const p = pcm(0, 1)
  assert.throws(() => separationMetrics(p, p, pcm(1)), RangeError)
  assert.throws(() => separationMetrics(p, p, p, 0), RangeError)
  assert.throws(() => separationMetrics(p, pcm(1, Infinity), p), RangeError)
})
