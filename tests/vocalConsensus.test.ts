import { describe, expect, it, vi } from 'vitest'
import { confirmMelody, type Witness } from '../src/learning/vocalConsensus'
import { periodCheck, vocalFocus } from '../src/learning/vocalFocus'
import type { VocalNote } from '../src/learning/vocalImport'

function vowel(rate: number, hz = 220, side = 0) {
  return Float32Array.from({ length: rate }, (_, i) => {
    const t = (2 * Math.PI * i) / rate
    return (
      0.2 * Math.sin(t * hz) +
      0.14 * Math.sin(t * 2 * hz) +
      0.11 * Math.sin(t * 3 * hz) +
      side * Math.sin(t * 313)
    )
  })
}

const lead = vowel(16000)
const mix = { left: vowel(44100, 220, 0.27), right: vowel(44100, 220, -0.27) }
const note: VocalNote = {
  start: 0.2,
  end: 0.75,
  midi: 57,
  risk: 'check',
  review: 'pitch',
  evidence: { voice: 0.85, pitch: 0.7, timing: 0.6 },
}
const predict =
  (hz = 220): Witness =>
  async (ticks) =>
    ticks.map(() => [hz, 0.93])
const run = (n: VocalNote, voice = lead, witness = predict(), a4 = 440) =>
  confirmMelody([n], voice, mix, a4, new AbortController().signal, witness)

describe('离线多窗交叉复核', () => {
  it('用音符边界内的独立周期检查否决持续偏音，跳过静音与太短的区间', () => {
    const check = periodCheck(lead, 440)
    expect(check(note)).toEqual({ opposed: false, stable: true })
    expect(check({ ...note, midi: 58 })).toEqual({ opposed: true, stable: false })
    expect(check({ ...note, end: note.start + 0.06 })).toEqual({ opposed: false, stable: false })
    expect(periodCheck(new Float32Array(16000), 440)(note)).toEqual({ opposed: false, stable: false })
  })
  it('长任务分批时短读保留原结果，禁止仅应用首批证据', async () => {
    const events = Array.from({ length: 60 }, (_, i) => ({
      ...note,
      start: i * 0.5,
      end: i * 0.5 + 0.45,
    }))
    const probe = vi.fn(predict()).mockImplementationOnce(predict()).mockResolvedValueOnce([])
    const result = await confirmMelody(
      events,
      new Float32Array(16000 * 30),
      mix,
      440,
      new AbortController().signal,
      probe,
    )
    expect(result).toEqual(events)
    expect(probe).toHaveBeenCalledTimes(2)
    const times = probe.mock.calls.flatMap(([ticks]) => ticks)
    expect(times.every((t, i) => i === 0 || t > times[i - 1])).toBe(true)
  })
  it('双声道差分压制偏侧乐器，使用指定调音，缺帧和越界无证据', () => {
    const check = vocalFocus(lead, mix, 442)
    const f = check(50)
    for (const pitch of [f.short, f.long, f.focused, f.mix])
      expect(pitch).toBeCloseTo(69 + 12 * Math.log2(220 / 442), 1)
    expect(check(0).focused).toBeUndefined()
    const silence = lead.slice()
    silence.fill(0, 7920, 8080)
    expect(vocalFocus(silence, mix, 440)(50).silent).toBe(true)
  })
  it('只改变分级，保留休止、同音再起、强拍和源快照', async () => {
    const events = [
      { ...note, end: 0.4 },
      { ...note, start: 0.46 },
    ]
    const snapshot = structuredClone(events)
    const probe = vi.fn(predict())
    const result = await confirmMelody(events, lead, mix, 440, new AbortController().signal, probe)
    expect(probe).toHaveBeenCalledOnce()
    const ticks = probe.mock.calls[0][0]
    expect(ticks.every((t, i) => t % 2 === 1 && (!i || t > ticks[i - 1]) && (t < 40 || t >= 46))).toBe(
      true,
    )
    expect(result.map((n) => [n.start, n.end, n.midi])).toEqual(
      events.map((n) => [n.start, n.end, n.midi]),
    )
    expect(result.every((n) => n.risk === 'pass' && !n.review)).toBe(true)
    expect(events).toEqual(snapshot)
  })
  it('稳定的半音修正仍待核对，标准音偏移同时作用于模型和频谱', async () => {
    const old = { ...note, midi: 58 }
    expect((await run(old))[0]).toMatchObject({ ...old, midi: 57, auto: 'pitch', risk: 'check' })
    expect((await run(old, lead, predict(), 440 / 2 ** (1 / 12)))[0]).toMatchObject({
      midi: 58,
      risk: 'pass',
    })
    expect((await run(note, lead, predict(440)))[0]).toEqual(note)
  })
  it('缺失、静音、反向预测及孤立单帧均不放行', async () => {
    const gap = lead.slice()
    gap.fill(0, 6000, 7200)
    for (const x of [gap, new Float32Array(16000)]) expect(await run(note, x)).toEqual([note])
    expect(await run(note, lead, async () => [])).toEqual([note])
    expect(
      await run(note, lead, async (ticks) => ticks.map((t) => [220, t === 31 ? 0.95 : 0])),
    ).toEqual([note])
    expect(await run(note, lead, predict(200))).toEqual([note])
  })
  it('不动已确认、已通过、伴奏、短音和八度复核，也不放行高风险', async () => {
    const inputs: VocalNote[] = [
      { ...note, risk: 'pass' },
      { ...note, review: 'backing' },
      { ...note, end: 0.3 },
      { ...note, auto: 'octave' },
    ]
    const reviewed = { ...note, reviewed: true }
    const probe = vi.fn(predict())
    for (const n of [...inputs, reviewed]) expect(await run(n, lead, probe)).toEqual([n])
    expect(probe).not.toHaveBeenCalled()
    expect((await run({ ...note, risk: 'high' }))[0].risk).toBe('high')
  })
  it('取消时丢弃整批结果，不再应用待返回的第二模型', async () => {
    const c = new AbortController()
    await expect(
      confirmMelody([note], lead, mix, 440, c.signal, async (ticks) => {
        c.abort()
        return predict()(ticks)
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(note.risk).toBe('check')
  })
})
