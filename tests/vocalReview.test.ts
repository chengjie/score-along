import { describe, expect, it } from 'vitest'
import type { VocalNote } from '../src/learning/vocalImport'
import { reviewPhrases, reviewRisk } from '../src/learning/vocalReview'
import { recheckMix } from '../src/learning/vocalRecheck'

const event = (start: number, end: number, midi = 69, confidence = 0.4): VocalNote => ({
  start,
  end,
  midi,
  confidence,
})
const tone = (hz = 440) =>
  Float32Array.from({ length: 16000 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * hz * i) / 16000))
const track = (pitch = 69, weight = 0.88) =>
  Array.from({ length: 100 }, (_, i): [number, number, number] => [i / 100, pitch, weight])
const signal = new AbortController().signal
const run = (notes: VocalNote[], points = track(), lead = tone(), a4 = 440) =>
  recheckMix(notes, points, lead, a4, signal)

describe('按短句复核', () => {
  it('优先高风险，保留上下文，筛选不影响同句普通疑点', () => {
    const notes = [
      event(0, 0.4),
      event(1, 1.3),
      { ...event(1.3, 1.6), risk: 'high' as const },
      event(1.6, 2, 69, 0.95),
    ]
    const all = reviewPhrases(notes)
    expect(all.map((g) => g.pending)).toEqual([[1, 2], [0]])
    expect(all[0]).toMatchObject({ first: 1, last: 3, start: 0.85, end: 2.15, high: true })
    expect(reviewPhrases(notes, true)).toEqual([{ ...all[0], pending: [2] }])
    const accepted = notes.map((n, i) => (i === 2 ? { ...n, reviewed: true } : n))
    expect(reviewPhrases(accepted, true)).toEqual([])
    expect(reviewPhrases(accepted).map((g) => g.pending)).toEqual([[0], [1]])
    expect(reviewPhrases(accepted)[0].start).toBe(0)
  })
  it('覆盖每个待核对音一次，停顿和长句分组稳定', () => {
    const list = Array.from({ length: 10 }, (_, i) => event(i * 0.5, i * 0.5 + 0.5))
    expect(reviewPhrases(list).map((g) => g.last)).toEqual([8, 9])
    expect(reviewPhrases([event(0, 0.2), event(0.65, 0.8)])).toHaveLength(2)
    expect(reviewPhrases([])).toEqual([])
    expect(reviewPhrases([event(0, 7), event(7, 7.3)]).flatMap((g) => g.pending)).toEqual([0, 1])
  })
  it('旧结果沿用原阈值，人工确认优先于计算分数', () => {
    expect(reviewRisk(event(0, 0.2, 69, 0.65))).toBe('pass')
    expect(reviewRisk(event(0, 0.2, 69, 0.64))).toBe('check')
    expect(reviewRisk({ ...event(0, 0.2), review: 'pitch' })).toBe('high')
    expect(reviewRisk({ ...event(0, 0.2), risk: 'high', reviewed: true })).toBe('pass')
  })
})

describe('增强混音二次校正', () => {
  it('模型和分离波形同向持续支持才改半音，保留完整还原快照', async () => {
    const notes = [event(0.1, 0.5, 70)]
    const { notes: out, beforeReview } = await run(notes)
    expect(out[0]).toMatchObject({ auto: 'pitch', midi: 69, risk: 'pass' })
    expect(beforeReview).toEqual([event(0.1, 0.5, 70)])
    expect(notes[0].midi).toBe(70)
    expect(out[0]).not.toBe(notes[0])
    const conflict = await run(notes, track(), tone(466.16))
    expect(conflict.notes[0]).toMatchObject({ midi: 70, risk: 'high', review: 'pitch' })
    expect(conflict.beforeReview).toBeUndefined()
  })
  it('另一算法持续反驳的清晰音高至少应提示，稳定单音不产生撤销记录', async () => {
    const notes = [event(0.1, 0.6)]
    const good = await run(notes)
    expect(good.notes[0].evidence?.pitch).toBeGreaterThan(0.9)
    expect(good.notes[0].risk).toBe('pass')
    expect(good.beforeReview).toBeUndefined()
    expect((await run(notes, track(), tone(523.25))).notes[0].risk).not.toBe('pass')
  })
  it('真实八度跳进不折回，孤立八度需两侧支持且保留人工复核', async () => {
    const notes = [event(0.1, 0.3), event(0.3, 0.55, 81), event(0.55, 0.85)]
    const result = await run(notes)
    expect(result.notes[1]).toMatchObject({ auto: 'octave', midi: 69, risk: 'check' })
    expect(result.beforeReview?.[1].midi).toBe(81)
    expect((await run([notes[1]])).notes[0].midi).toBe(81)
    const high = await run([notes[1]], track(81), tone(880))
    expect(high.notes[0]).toMatchObject({ midi: 81, risk: 'pass' })
  })
  it('短暂失声、缺帧和重复帧均不能当连续的半音支持', async () => {
    const notes = [event(0.1, 0.55, 70)]
    const interrupted = track().filter((_, i) => i < 29 || i >= 35)
    for (const sparse of [
      interrupted,
      [...interrupted, ...interrupted],
      track().map((p, i) => (i >= 29 && i < 35 ? ([p[0], 0, 0] as [number, number, number]) : p)),
    ]) {
      const {
        notes: [n],
      } = await run(notes, sparse)
      expect(n.midi).toBe(70)
      expect(n.risk).not.toBe('pass')
    }
    const silent = await run(notes, track(), new Float32Array(16000))
    expect(silent.notes[0].risk).toBe('high')
    expect(silent.notes[0].evidence?.voice).toBe(0)
  })
  it('相邻稳定元音可以移动共享边界，不跨越休止或改写同音', async () => {
    const notes = [event(0.1, 0.4, 69), event(0.4, 0.9, 72)]
    const raw = track()
    const lead = tone()
    lead.set(tone(523.25).subarray(0, 8800), 7200)
    for (let i = 45; i < raw.length; i++) raw[i][1] = 72
    const {
      notes: [a, b],
      beforeReview,
    } = await run(notes, raw, lead)
    expect(a.end).toBeGreaterThan(0.42)
    expect(a.end).toEqual(b.start)
    expect(a.auto).toBe('timing')
    expect(beforeReview?.[0].end).toBe(0.4)
    const rest = await run([notes[0], event(0.41, 0.9, 72)], raw, lead)
    expect(rest.notes[0].end).toBe(0.4)
    expect(rest.notes[1].start).toBe(0.41)
    expect((await run([notes[0], event(0.4, 0.9)])).notes).toHaveLength(2)
  })
  it('对不同基准音只换算一次，音头起伏不会误改成邻音', async () => {
    const lead = tone(415)
    lead.set(tone(415 * 2 ** (1 / 12)).subarray(0, 2560))
    const raw = track(69 + 12 * Math.log2(415 / 440))
    for (let i = 10; i < 16; i++) raw[i][1]++
    const out = await run([event(0.1, 0.6)], raw, lead, 415)
    expect(out.notes[0]).toMatchObject({ midi: 69, risk: 'pass' })
    expect(out.notes[0].evidence?.timing).toBeLessThan(1)
    expect(out.beforeReview).toBeUndefined()
  })
  it('取消时停止计算，无模型轨迹或人声时保留原结果', async () => {
    const notes = [event(0, 0.4)]
    const aborted = new AbortController()
    aborted.abort()
    await expect(recheckMix(notes, track(), tone(), 440, aborted.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(await run(notes, [])).toEqual({ notes })
    expect(await run(notes, track(), new Float32Array())).toEqual({ notes })
  })
})
