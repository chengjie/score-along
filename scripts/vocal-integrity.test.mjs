import assert from 'node:assert/strict'
import test from 'node:test'
import { melodyIntegrity, protectedOnsets } from './vocal-metrics.mjs'

const n = (start, end, midi = 60, risk = 'pass') => ({ start, end, midi, risk })
const near = (a, b) => assert(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`)

test('合并后保留发声仍可能少一次起音，旧版短音的自动通过风险单独统计', () => {
  const before = [n(0.82, 1, 61, 'high'), n(0, 0.8)]
  const m = melodyIntegrity(before, [n(0, 1)])
  assert.equal(before[0].start, 0.82)
  assert.equal(m.beforeNotes, 2)
  assert.equal(m.afterNotes, 1)
  near(m.beforeSeconds, 0.98)
  near(m.afterSeconds, 1)
  near(m.lostSeconds, 0)
  near(m.addedSeconds, 0.02)
  assert.equal(m.uncoveredNotes, 0)
  assert.equal(m.matchedOnsets, 1)
  assert.equal(m.matchedOffsets, 0)
  assert.equal(m.passSegments, 2)
  assert.equal(m.promotedSegments, 1)
  assert.equal(m.changedPassSegments, 1)
  near(m.passSeconds, 0.98)
  near(m.changedPassSeconds, 0.18)
  assert(!('reference' in m))
})

test('拆分后按原段去重，半音边界与未自动通过的变化均不计入风险', () => {
  const m = melodyIntegrity(
    [n(0, 1, 60, 'check')],
    [n(0, 0.2, 60.5), n(0.2, 0.3, 59), n(0.3, 0.6, 61), n(0.6, 1, 62, 'high')],
  )
  assert.equal(m.passSegments, 1)
  assert.equal(m.promotedSegments, 1)
  assert.equal(m.changedPassSegments, 1)
  near(m.passSeconds, 0.6)
  near(m.changedPassSeconds, 0.4)
})

test('等长的删音和补音分别统计，首尾相接没有共同发声时间', () => {
  const m = melodyIntegrity([n(0, 1), n(2, 3)], [n(0.25, 2), n(3, 3.25)])
  assert.equal(m.beforeSeconds, m.afterSeconds)
  assert.equal(m.lostSeconds, 1.25)
  assert.equal(m.addedSeconds, 1.25)
  assert.equal(m.uncoveredNotes, 1)
})

test('起音一对一匹配，包含50毫秒边界，收音按同一对音符核对且不受音高影响', () => {
  const before = [n(0, 0.04), n(0.04, 0.1), n(1, 2)]
  const m = melodyIntegrity(before, [n(0.05, 0.09, 62), n(1.05, 2.2)])
  assert.equal(m.matchedOnsets, 2)
  assert.equal(m.matchedOffsets, 2)
  assert.equal(melodyIntegrity(before, [n(1.050001, 2)]).matchedOnsets, 0)
  assert.equal(melodyIntegrity(before, [n(1.05, 2.200001)]).matchedOffsets, 0)
})

test('有独立标注时区分缺少起音和整段未覆盖，允许标注交叠', () => {
  const ref = [n(0, 0.55), n(0.5, 1), n(2, 3)]
  const m = melodyIntegrity([n(0, 0.5), n(0.5, 1)], [n(0, 1), n(2, 3)], ref)
  assert.deepEqual(m.reference, {
    notes: 3,
    before: { matchedOnsets: 2, matchedOffsets: 2, missedOnsets: 1, uncoveredNotes: 1 },
    after: { matchedOnsets: 2, matchedOffsets: 1, missedOnsets: 1, uncoveredNotes: 0 },
  })
})

test('空输入和超长休止不分配逐帧数组，拒绝无效或交叠的主旋律', () => {
  assert(Object.values(melodyIntegrity([], [], null)).every((value) => value === 0))
  const far = n(1e9, 1e9 + 1)
  assert.equal(melodyIntegrity([far], []).lostSeconds, 1)
  assert.equal(melodyIntegrity([], [far]).addedSeconds, 1)
  assert.throws(() => melodyIntegrity([n(0, 1), n(0.9, 2)], []), RangeError)
  assert.throws(() => melodyIntegrity([], [n(0, 1, NaN)]), RangeError)
  assert.throws(() => melodyIntegrity([], [], [n(-1, 0)]), RangeError)
})

const grid = { bpm: 120, downbeat: 0, meter: '4/4' }
const silent = new Float32Array(16000)

test('各类起音共用一对一匹配，短音被删时优先保留邻音的原始起点', () => {
  const before = [n(0, 0.04), n(0.04, 0.2), n(0.5, 1, 62), n(1, 1.4, 62)]
  const after = [n(0.04, 0.2), n(0.55, 1, 63), n(1.050001, 1.4, 62)]
  const m = protectedOnsets(before, after, silent, grid)
  assert.deepEqual(m.all, { before: 4, kept: 2, exact: 1, lost: 2, maxShiftMs: 50 })
  assert.deepEqual(m.same, { before: 2, kept: 1, exact: 1, lost: 1, maxShiftMs: 0 })
  assert.deepEqual(m.pause, { before: 2, kept: 1, exact: 0, lost: 1, maxShiftMs: 50 })
  assert.deepEqual(m.strong, { before: 3, kept: 1, exact: 1, lost: 2, maxShiftMs: 0 })
  assert.deepEqual(m.attack, { before: 0, kept: 0, exact: 0, lost: 0, maxShiftMs: 0 })
})

test('临近起音出现多种配对时先最大化保留数，再最小化偏移', () => {
  const before = [n(0.05, 0.11), n(0.11, 0.3)]
  const after = [n(0, 0.06), n(0.06, 0.3)]
  const m = protectedOnsets(before, after, silent, grid)
  assert.deepEqual(m.all, { before: 2, kept: 2, exact: 0, lost: 0, maxShiftMs: 50 })
  assert.equal(m.all.kept, melodyIntegrity(before, after).matchedOnsets)
})

test('按四分音符 BPM 计算各拍号的强拍，支持弱起和正负 60 毫秒边界', () => {
  const strong = (meter, time) =>
    protectedOnsets([n(time, time + 0.1)], [], silent, { meter, bpm: 60, downbeat: 3.25 }).strong.lost
  for (const meter of ['2/4', '4/4']) {
    assert.equal(strong(meter, 1.19), 1)
    assert.equal(strong(meter, 5.31), 1)
    assert.equal(strong(meter, 5.310001), 0)
    assert.equal(strong(meter, 4.25), 0)
  }
  assert.equal(strong('3/4', 0.25), 1)
  assert.equal(strong('3/4', 1.25), 0)
  assert.equal(strong('6/8', 4.75), 1)
  assert.equal(strong('6/8', 5.25), 0)
})

test('相邻 30 毫秒内音量和高频变化同步跃升才算明显再发音，首尾不补零', () => {
  const before = [n(0, 0.2), n(0.2, 0.4), n(0.4, 0.99), n(0.99, 1)]
  const lead = Float32Array.from(silent, (_, i) => (i % 2 ? 1 : -1) * (i < 3200 ? 0.001 : 0.1))
  const m = protectedOnsets(before, [n(0, 1)], lead, grid)
  assert.deepEqual(m.attack, { before: 1, kept: 0, exact: 0, lost: 1, maxShiftMs: 0 })
  assert.equal(protectedOnsets(before, before, lead, grid).attack.exact, 1)
  assert.equal(
    protectedOnsets(
      before,
      [],
      lead.map((x) => x * 0.03),
      grid,
    ).attack.before,
    0,
  )
  const highOnly = Float32Array.from(silent, (_, i) => (i < 3200 || i % 2 ? 0.1 : -0.1))
  assert.equal(protectedOnsets(before, [], highOnly, grid).attack.before, 0)
})

test('空主旋律不泄露逐音信息，非法节拍、重叠音符和无效音频类型报错', () => {
  const m = protectedOnsets([], [], new Float32Array(), grid)
  assert(Object.values(m).every((group) => Object.values(group).every((value) => value === 0)))
  for (const bad of [{ bpm: 0 }, { meter: '7/8' }, { downbeat: NaN }])
    assert.throws(() => protectedOnsets([], [], silent, { ...grid, ...bad }), RangeError)
  assert.throws(() => protectedOnsets([], [n(0, 1), n(0.5, 2)], silent, grid), RangeError)
  assert.throws(() => protectedOnsets([], [], null, grid), TypeError)
})
