import { describe, expect, it } from 'vitest'
import { segmentPitches, validCorrection, vocalSteps } from '../src/learning/vocalImport'
import { refineNotes } from '../src/learning/vocalRefine'

const hold = (midi: number, n = 5): number[] => Array(n).fill(midi)
const segment = (...pitch: number[]) => segmentPitches(Float32Array.from(pitch), pitch.length / 50)
const event = (start: number, end: number, midi: number) => ({ start, end, midi })
const frames = (first: number, count: number, midi: number, confidence = 0.95) =>
  Array.from({ length: count }, (_, i): [number, number, number] => [
    (first + i) / 100,
    midi,
    confidence,
  ])

describe('轻量转谱分段', () => {
  it('去掉单帧和双帧倍频尖峰，不修改原始采集值', () => {
    const pitches = Float32Array.from([...hold(69), 81, ...hold(69), 57, 57, ...hold(69)])
    const before = pitches.slice()
    expect(segmentPitches(pitches, 0.36)).toEqual([event(0, 0.36, 69)])
    expect(pitches).toEqual(before)
  })
  it('只合并同音之间不超过 40 毫秒的识别中断', () => {
    expect(segment(...hold(69), NaN, NaN, ...hold(69))).toEqual([event(0, 0.24, 69)])
    expect(segment(...hold(69), NaN, NaN, ...hold(70))).toEqual([
      event(0, 0.1, 69),
      event(0.14, 0.24, 70),
    ])
    expect(segment(...hold(69), NaN, NaN, NaN, ...hold(69))).toEqual([
      event(0, 0.1, 69),
      event(0.16, 0.26, 69),
    ])
  })
  it('即使短暂停顿，电平明确为静音也保留两次同音起音', () => {
    const x = Float32Array.from([...hold(69), NaN, NaN, ...hold(69)])
    expect(segmentPitches(x, 0.24, { silent: (i) => i === 5 })).toEqual([
      event(0, 0.1, 69),
      event(0.14, 0.24, 69),
    ])
  })
  it('短暂失锁可以合并音符，但丢失的帧不提供置信度', () => {
    const x = Float32Array.from([...hold(69), NaN, NaN, ...hold(69)])
    const out = segmentPitches(x, 0.24, { confidence: new Float32Array(x.length).fill(1) })
    expect(out[0].confidence).toBeCloseTo(10 / 12)
  })
  it('保留持续 100 毫秒的八度大跳与半音，首尾留白不变', () => {
    expect(segment(NaN, ...hold(69), ...hold(81), ...hold(69), ...hold(70), NaN)).toEqual([
      event(0.02, 0.12, 69),
      event(0.12, 0.22, 81),
      event(0.22, 0.32, 69),
      event(0.32, 0.42, 70),
    ])
  })
})

describe('离线旋律校准', () => {
  it('先统一标准音再取整，音符与轨迹只校准一次', () => {
    const raw = 69 + 12 * Math.log2(415 / 440)
    const points = frames(10, 20, raw)
    for (const notes of [[], [event(0.1, 0.3, raw)]]) {
      const out = refineNotes(notes, points, 1, 415)
      expect(out).toHaveLength(1)
      expect(out[0].midi).toBe(69)
      expect(out[0].start).toBe(0.1)
      expect(out[0].end).toBeCloseTo(0.3)
      expect(out[0].confidence).toBeCloseTo(0.95)
    }
  })
  it('无轨迹时保留可用证据和两个独立同音，不生成置信度', () => {
    const source = [event(0.1, 0.23, 69.1), { ...event(0.23, 0.44, 69.3), confidence: 0.78 }]
    expect(refineNotes(source, [], 0.9, 440)).toEqual([
      event(0.1, 0.23, 69),
      { ...event(0.23, 0.44, 69), confidence: 0.78 },
    ])
    expect(refineNotes([], [], 1, 440)).toEqual([])
  })
  it('按时间排序，裁掉重叠和越界时长，保留前后及中间休止', () => {
    const source = [event(0.52, 0.7, 70), event(0.2, 0.56, 69), event(0.3, 0.4, 66), event(1, 2, 69)]
    const before = structuredClone(source)
    const out = refineNotes(source, [], 1.5, 440)
    expect(out).toEqual([event(0.2, 0.56, 69), event(0.56, 0.7, 70), event(1, 1.5, 69)])
    expect(out.every((n, i) => validCorrection(out, i, n, 1.5))).toBe(true)
    expect(vocalSteps(out, 1.5, 60).map((n) => n.midi)).toEqual([null, 69, 70, null, 69])
    expect(source).toEqual(before)
  })
  it('八度冲突标为待核对，避免把真实大跳改成邻近音区', () => {
    const notes = [event(0, 0.25, 69), event(0.25, 0.5, 81)]
    const out = refineNotes(notes, frames(0, 50, 69), 0.5, 440)
    expect(out.map((n) => n.midi)).toEqual([69, 81])
    expect(out[0].confidence).toBeGreaterThanOrEqual(0.65)
    expect(out[1].confidence).toBeLessThan(0.65)
    expect(
      refineNotes(notes, [...frames(0, 25, 69), ...frames(25, 25, 81)], 0.5, 440)[1].confidence,
    ).toBeCloseTo(0.95)
  })
  it('只在音符靠近半音分界且轨迹可靠时修正半音', () => {
    const notes = [event(0, 0.25, 69.54)]
    expect(refineNotes(notes, frames(0, 25, 69.1), 0.25, 440)[0].midi).toBe(69)
    expect(refineNotes(notes, frames(0, 25, 69.1, 0.6), 0.25, 440)[0].midi).toBe(70)
    expect(refineNotes([event(0, 0.25, 70)], frames(0, 25, 69), 0.25, 440)[0].midi).toBe(70)
  })
  it('音高正好靠近两个半音的分界时，以音符中段的稳定音高辅助判断', () => {
    const raw = [event(0, 0.3, 69.49)]
    const central = [...frames(0, 4, 69), ...frames(4, 22, 69.93, 0.73), ...frames(26, 4, 69)]
    expect(refineNotes(raw, central, 0.3, 440, 'dry')[0].midi).toBe(69)
    expect(refineNotes(raw, central, 0.3, 440, 'mix')[0].midi).toBe(70)
    expect(refineNotes(raw, frames(6, 6, 69.93), 0.3, 440, 'mix')[0].midi).toBe(69)
    expect(refineNotes(raw, frames(0, 30, 81), 0.3, 440, 'mix')[0].midi).toBe(69)
    expect(refineNotes([event(0, 0.3, 69.38)], central, 0.3, 440, 'mix')[0].midi).toBe(69)
    expect(
      refineNotes([event(0, 0.3, 69.51)], frames(0, 30, 69.1, 0.64), 0.3, 440, 'mix')[0].midi,
    ).toBe(70)
  })
  it('混音以连续可靠的相邻音高修正早切和晚切，不改变清唱或输入值', () => {
    const events = [event(0, 0.3, 64), event(0.3, 0.6, 66)]
    const copy = structuredClone(events)
    for (const boundary of [26, 34]) {
      const pitch = [...frames(0, boundary, 64), ...frames(boundary, 60 - boundary, 66)]
      const [a, b] = refineNotes(events, pitch, 0.6, 440, 'mix')
      expect(a.end).toBeCloseTo((boundary - 0.5) / 100)
      expect(a.end).toBe(b.start)
      expect(refineNotes(events, pitch, 0.6, 440, 'dry')[0].end).toBe(0.3)
    }
    expect(events).toEqual(copy)
  })
  it('保留同音、休止与真实八度边界，出现弱帧、孤立尖峰和时间缺口时不挪动起音', () => {
    const notes = [event(0, 0.3, 64), event(0.3, 0.6, 66)]
    const line = [...frames(0, 35, 64), ...frames(35, 25, 66)]
    const time = (ns: typeof notes, points: typeof line) =>
      refineNotes(ns, points, 0.6, 440, 'mix')[0].end
    expect(time([notes[0], event(0.3, 0.6, 64)], line)).toBe(0.3)
    expect(time([notes[0], event(0.3, 0.6, 76)], line)).toBe(0.3)
    expect(time([notes[0], event(0.31, 0.6, 66)], line)).toBe(0.3)
    expect(time(notes, [...frames(0, 31, 64), ...frames(31, 29, 66)])).toBe(0.3)
    expect(
      time(
        notes,
        line.filter(([t]) => t < 0.3 || t >= 0.33),
      ),
    ).toBe(0.3)
    expect(time(notes, frames(0, 60, 64, 0.2))).toBe(0.3)
  })
  it('连续轨迹可以修正接近 100 毫秒的换音，不能跨过缺帧或压缩短音', () => {
    const events = [event(0, 0.4, 64), event(0.4, 0.8, 67)]
    for (const pos of [31, 49]) {
      const track = [...frames(0, pos, 64), ...frames(pos, 80 - pos, 67)]
      const [a, b] = refineNotes(events, track, 0.8, 440, 'mix')
      expect(a.end).toBeCloseTo((pos - 0.5) / 100)
      expect(a.end).toBe(b.start)
      const gap = track.filter(([t]) => t < 0.39 || t > 0.42)
      expect(refineNotes(events, gap, 0.8, 440, 'mix')[0].end).toBe(0.4)
    }
    const brief = [event(0, 0.4, 64), event(0.4, 0.46, 67)]
    expect(refineNotes(brief, frames(0, 46, 64), 0.46, 440, 'mix')[0].end).toBe(0.4)
    const held = refineNotes(events, frames(0, 80, 64), 0.8, 440, 'mix')
    expect(held[0].end).toBe(0.4)
    expect(held[1].review).toBe('pitch')
  })
  it('分清持续音高冲突和不稳定的边缘，缺帧不给额外置信度', () => {
    const notes = [event(0, 0.3, 64)]
    const result = (track: [number, number, number][]) => refineNotes(notes, track, 0.3, 440, 'mix')[0]
    const conflict = result([...frames(0, 10, 64), ...frames(10, 9, 66), ...frames(19, 11, 64)])
    expect(conflict.review).toBe('pitch')
    expect(conflict.confidence).toBeLessThan(0.65)
    const center = frames(6, 18, 64, 0.7)
    expect(result([...frames(0, 6, 0, 0), ...center, ...frames(24, 6, 0, 0)]).review).toBe('boundary')
    expect(result(center).confidence).toBeCloseTo(0.42)
    const release = result([...frames(0, 6, 0, 0), ...frames(6, 18, 64), ...frames(24, 6, 0, 0)])
    expect(release.confidence).toBeGreaterThan(0.65)
    expect(release.review).toBeUndefined()
  })
  it('混音只缩短帧覆盖完整的长无声边缘，保留辅音余量和缺帧区域', () => {
    const note = [event(0, 0.4, 62)]
    const track = [...frames(0, 10, 0, 0), ...frames(10, 20, 62), ...frames(30, 10, 0, 0)]
    const [mixed] = refineNotes(note, track, 0.4, 440, 'mix')
    expect(mixed.start).toBeCloseTo(0.08)
    expect(mixed.end).toBeCloseTo(0.32)
    expect(refineNotes(note, track, 0.4, 440, 'dry')[0]).toMatchObject(note[0])
    const sparse = track.filter(([t]) => t < 0.05 || t > 0.08)
    expect(refineNotes(note, sparse, 0.4, 440, 'mix')[0]).toMatchObject(note[0])
    const short = [...frames(0, 5, 0, 0), ...frames(5, 30, 62), ...frames(35, 5, 0, 0)]
    expect(refineNotes(note, short, 0.4, 440, 'mix')[0]).toMatchObject(note[0])
    const conflict = [...frames(0, 10, 0, 0), ...frames(10, 20, 74), ...frames(30, 10, 0, 0)]
    expect(refineNotes(note, conflict, 0.4, 440, 'mix')[0]).toMatchObject(note[0])
  })
  it('混音中仅剔除有完整帧证据且极少发声的片段，保留清唱、缺帧、短音及八度冲突', () => {
    const notes = [
      event(0, 0.1, 69),
      event(0.1, 0.2, 65),
      event(0.2, 0.3, 74),
      event(0.3, 0.4, 81),
      event(0.4, 0.44, 60),
    ]
    const track = [
      ...frames(0, 10, 69),
      ...frames(10, 10, 65, 0.09),
      ...frames(20, 3, 0, 0),
      ...frames(30, 10, 69),
      ...frames(40, 4, 0, 0),
    ]
    expect(refineNotes(notes, track, 0.45, 440, 'mix').map((n) => n.midi)).toEqual([69, 74, 81, 60])
    expect(refineNotes(notes, track, 0.45, 440, 'dry')).toHaveLength(5)
    expect(refineNotes(notes.slice(0, 2), frames(0, 20, 0, 0), 0.2, 440, 'mix')).toHaveLength(2)
    expect(refineNotes(notes, [], 0.45, 440, 'mix')).toEqual(notes)
  })
  it('不将静音、缺帧和重复时间戳计为有效音高证据', () => {
    const points = [...frames(0, 10, 69, 1), ...frames(0, 10, 69, 1), ...frames(10, 40, 0, 0)].reverse()
    const original = structuredClone(points)
    const out = refineNotes([event(0, 1, 69)], points, 1, 440)
    expect(out[0].confidence).toBeCloseTo(0.1)
    expect(points).toEqual(original)
  })
  it('置信度保持在 0 到 1 之间，边界值不会因浮点误差变成待核对', () => {
    const notes = [event(0, 1, 69)]
    expect(refineNotes(notes, frames(0, 100, 69, 0.65), 1, 440)[0].confidence).toBe(0.65)
    expect(refineNotes(notes, frames(0, 100, 69, 1.5), 1, 440)[0].confidence).toBe(1)
    expect(refineNotes(notes, frames(0, 100, 69, -1), 1, 440)[0].confidence).toBe(0)
    const confidence = Float32Array.of(NaN, -2, 3, 1, 1)
    expect(segmentPitches(Float32Array.from(hold(69)), 0.1, { confidence })[0].confidence).toBe(0.6)
  })
  it('没有音符时按整曲秒轴分段，静音和低置信轨迹不成音', () => {
    const points = [
      ...frames(0, 25, 0, 0),
      ...frames(25, 10, 69),
      ...frames(35, 20, 69, 0.3),
      ...frames(55, 10, 69),
    ]
    const result = refineNotes([], points, 1, 440)
    expect(result.map(({ start, end, midi }) => [start, end, midi])).toEqual([
      [0.25, 0.35, 69],
      [0.55, 0.65, 69],
    ])
    expect(refineNotes([], frames(0, 100, 0, 0), 1, 440)).toEqual([])
  })
  it('长缺口不延长发声时值，两个有效片段可单独成音', () => {
    const result = refineNotes([], [...frames(0, 10, 69), ...frames(100, 10, 69)], 1.2, 440)
    expect(result.map(({ start, end }) => [start, end])).toEqual([
      [0, 0.1],
      [1, 1.1],
    ])
  })
  it('无效的时间与音高不进入可编辑曲谱', () => {
    const notes = [
      event(-0.02, 0.2, 69),
      event(0.3, 0.31, 73),
      event(0.4, 0.5, NaN),
      event(0.5, 0.6, 132),
      event(0.7, Infinity, 69),
    ]
    expect(refineNotes(notes, [], 1, 440)).toEqual([event(0, 0.2, 69)])
    expect(() => refineNotes(notes, [], NaN, 440)).toThrow()
    expect(() => refineNotes(notes, [], 601, 440)).toThrow()
    expect(() => refineNotes(notes, [], 1, 0)).toThrow()
  })
})
