import { describe, it, expect } from 'vitest'
import type { VocalNote } from '../src/learning/vocalImport'
import { recheckMix } from '../src/learning/vocalRecheck'
import { traceMelody, followMelody, melodyReviewer } from '../src/learning/vocalMelody'
import { reviewRisk } from '../src/learning/vocalReview'

const note = (start: number, end: number, midi = 69): VocalNote => ({
  start,
  end,
  midi,
  confidence: 0.52,
})
const frames = (fn: (i: number) => number) =>
  Array.from({ length: 100 }, (_, i) => {
    const pitch = fn(i)
    return { pitch, weight: 0.93, yin: pitch }
  })
const tone = (rate: number, hz: number) =>
  Float32Array.from({ length: rate }, (_, i) => {
    const phase = (2 * Math.PI * i * hz) / rate
    return 0.3 * Math.sin(phase) + 0.12 * Math.sin(2 * phase) + 0.07 * Math.sin(3 * phase)
  })
const lead = tone(16000, 440),
  mix = { left: tone(44100, 440) }
const track = Array.from({ length: 100 }, (_, i): [number, number, number] => [i / 100, 69, 0.93])
const signal = new AbortController().signal

describe('增强混音的主旋律与原唱细节', () => {
  it('一次复核保留两份互不影响的谱和真实首轮快照', async () => {
    const seed = [note(0.1, 0.3), note(0.3, 0.62), note(0.72, 0.94)]
    const detail = await recheckMix(seed, track, lead, 440, signal)
    const both = await recheckMix(seed, track, lead, 440, signal, mix)
    expect(both.original).toEqual(detail)
    expect(both.notes).toHaveLength(2)
    expect(both.beforeReview).toEqual(seed)
    expect(both.notes[0]).toMatchObject({ start: 0.1, end: 0.62, midi: 69 })
    both.notes[0].midi = 63
    expect(both.original?.notes[0].midi).toBe(69)
    expect(seed[0].midi).toBe(69)
  })
  it('只有相邻且持续的独立音高才恢复，缺帧、弱残留及没有原声支持的休止不补音', () => {
    const n = [note(0.1, 0.3, 67), note(0.83, 0.98, 70)]
    const f = frames(() => 69).map((x, i) => (i < 30 || i >= 55 ? undefined : x))
    const out = traceMelody(n, f, lead, mix, 440)
    expect(out).toHaveLength(3)
    expect(out[1]).toMatchObject({ midi: 69, auto: 'pitch' })
    expect(out[1].start).toBeGreaterThanOrEqual(0.3)
    expect(out[1].end).toBeLessThan(0.56)
    expect(traceMelody(n, f, new Float32Array(16000), mix, 440)).toEqual(n)
    expect(traceMelody(n, f, lead, { left: new Float32Array(44100) }, 440)).toEqual(n)
    expect(
      traceMelody(
        n,
        f.map((x, i) => (i === 42 ? undefined : x)),
        lead,
        mix,
        440,
      ),
    ).toEqual(n)
  })
  it('两个稳定音被错识为一个时恢复换音，反复颤音不拆分', () => {
    const n = { ...note(0.1, 0.58), risk: 'high' as const }
    const out = traceMelody(
      [n],
      frames((i) => (i < 30 ? 71 : 69)),
      lead,
      mix,
      440,
    )
    expect(out.map((x) => x.midi)).toEqual([71, 69])
    expect(out[0].end).toBeCloseTo(0.3, 1)
    expect(out[1].start).toBe(out[0].end)
    const wobble = frames((i) => 69 + 0.74 * Math.sin(i * 0.38))
    expect(traceMelody([n], wobble, lead, mix, 440)).toEqual([n])
  })
  it('允许持续支持的全音校正，保护原调外的真实音符、同音、八度及休止', () => {
    const ns = [note(0.1, 0.25, 67), note(0.25, 0.4), note(0.5, 0.7, 81), note(0.7, 0.85, 70)]
    const f = frames((i) => (i < 50 ? 69 : i < 70 ? 81 : 70))
    followMelody(ns, f)
    expect(ns.map((n) => n.midi)).toEqual([69, 69, 81, 70])
    expect(ns.map((n) => n.start)).toEqual([0.1, 0.25, 0.5, 0.7])
    expect(ns[0].auto).toBe('pitch')
    expect(ns[1].auto).toBeUndefined()
  })
  it.each([-60, -50, 50, 60])('换音偏移 %i 毫秒时，受保护的起音只接受 50 毫秒以内的调整', (ms) => {
    const onset = 0.505
    const cut = (505 + ms) / 1000
    const f = frames((i) => (i / 100 < cut ? 69 : 71))
    const original = [note(0.1, onset), note(onset, 0.9, 71)]
    const free = structuredClone(original)
    followMelody(free, f)
    expect([free[0].end, free[1].start]).toEqual([cut, cut])
    const protectedNotes = structuredClone(original)
    followMelody(protectedNotes, f, (t) => t === onset)
    expect(protectedNotes).toEqual(Math.abs(ms) <= 50 ? free : original)
  })
  it('被首轮高置信掩盖的整音偏差与缺帧仍要核对', () => {
    const n = {
      ...note(0.1, 0.6),
      risk: 'pass' as const,
      evidence: { pitch: 0.92, timing: 0.78, voice: 0.95 },
    }
    for (const f of [
      frames(() => 70),
      frames(() => 69).map((x, i) => (i === 29 || i === 30 ? undefined : x)),
    ]) {
      const x = { ...n }
      melodyReviewer(f, mix, 440)(x)
      expect(reviewRisk(x)).toBe('high')
    }
    const held = { ...n }
    melodyReviewer(
      frames(() => 69),
      mix,
      440,
    )(held)
    expect(reviewRisk(held)).toBe('pass')
  })
  it('中断、空人声和缺轨迹不产生第二份分析', async () => {
    const raw = [note(0.2, 0.6)]
    await expect(recheckMix(raw, track, lead, 440, AbortSignal.abort(), mix)).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect((await recheckMix(raw, [], lead, 440, signal, mix)).original).toBeUndefined()
    expect(
      (await recheckMix(raw, track, new Float32Array(), 440, signal, mix)).original,
    ).toBeUndefined()
  })
})
