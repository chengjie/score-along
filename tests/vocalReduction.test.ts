import { describe, expect, it, vi } from 'vitest'
import type { VocalNote } from '../src/learning/vocalImport'
import type { Frames } from '../src/learning/vocalMelody'
import { reduceMelody } from '../src/learning/vocalReduction'
import type { Rhythm } from '../src/learning/vocalRhythm'

function grade(n: VocalNote) {
  n.confidence = 0.96
  n.evidence = { pitch: 0.93, timing: 0.94, voice: 0.95 }
  n.risk = 'pass'
}

function fixture(next = 69) {
  const notes: VocalNote[] = [
    { start: 0.12, end: 0.4, midi: 69 },
    { start: 0.4, end: 0.76, midi: next },
  ]
  notes.forEach(grade)
  const frames: Frames[number][] = Array.from({ length: 100 }, (_, i) => {
    const pitch = i < 40 ? 69 : next
    return { pitch, weight: 0.95, yin: pitch }
  })
  const rhythm: Rhythm = {
    bpm: 120,
    meter: '4/4',
    downbeat: 0,
    confidence: 0.9,
    meterConfidence: 0.9,
    fifths: 0,
    minor: false,
    keyConfidence: 0.8,
  }
  const tone = (rate: number) =>
    Float32Array.from({ length: rate }, (_, i) => {
      const hz = i < 0.4 * rate ? 440 : 440 * 2 ** ((next - 69) / 12)
      const phase = 2 * Math.PI * hz * (i / rate - 0.4)
      return 0.14 * Math.sin(phase) + 0.06 * Math.sin(2 * phase) + 0.03 * Math.sin(3 * phase)
    })
  const lead = tone(16000)
  const mix = { left: tone(44100) }
  const controller = new AbortController()
  const regrade = vi.fn(grade)
  const run = () => reduceMelody(notes, frames, lead, mix, 440, rhythm, controller.signal, regrade)
  return { notes, frames, rhythm, lead, mix, controller, regrade, run }
}

describe('主旋律精简保留独立起音和复核证据', () => {
  it('连续同音合并后保留外侧时间、重新评分且不改写原唱细节', async () => {
    const { notes, regrade, run } = fixture()
    notes[0].confidence = 0.8
    const before = structuredClone(notes)
    const out = await run()
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({
      start: 0.12,
      end: 0.76,
      midi: 69,
      auto: 'timing',
      confidence: 0.96,
      risk: 'pass',
      evidence: { pitch: 0.93, timing: 0.94, voice: 0.95 },
    })
    expect(regrade).toHaveBeenCalledOnce()
    expect(notes).toEqual(before)
  })

  it('有可靠强拍时，即使同音持续也保留两次起音', async () => {
    const { notes, rhythm, run } = fixture()
    rhythm.downbeat = 0.4
    expect(await run()).toEqual(notes)
  })

  it('相邻同音的音量突然增强时保留新起音', async () => {
    const { notes, lead, run } = fixture()
    for (let i = 6400; i < lead.length; i++) lead[i] *= 4
    expect(await run()).toEqual(notes)
  })

  it('音高跟踪连续也不能跨越实际静音', async () => {
    const { notes, lead, run } = fixture()
    lead.fill(0, 5760, 7040)
    expect(await run()).toEqual(notes)
  })

  it('音频连续时也不能跨越缺帧或无声标记', async () => {
    const { notes, frames, run } = fixture()
    frames[40] = undefined
    expect(await run()).toEqual(notes)
    frames[40] = { pitch: 69, weight: 0 }
    expect(await run()).toEqual(notes)
  })

  it('保留事件之间已有的短休止', async () => {
    const { notes, run } = fixture()
    notes[0].end = 0.38
    expect(await run()).toEqual(notes)
  })

  it.each([0, 1])('合并后不丢失第 %i 段内部缺帧造成的高风险', async (i) => {
    const { notes, frames, run } = fixture()
    notes[i].risk = 'high'
    notes[i].review = 'pitch'
    frames[i ? 58 : 24] = undefined
    const before = structuredClone(notes)
    const out = await run()
    expect(out.some((n) => n.risk === 'high' && n.review === 'pitch')).toBe(true)
    expect(notes).toEqual(before)
  })

  it('两侧各有持续音高时保留原始换音和时值', async () => {
    const { notes, run } = fixture(71)
    const before = structuredClone(notes)
    const out = await run()
    expect(out).toEqual(before)
    out[0].midi = 60
    expect(notes).toEqual(before)
  })

  it('开始前取消时不进入评分', async () => {
    const { controller, regrade, run } = fixture()
    controller.abort()
    await expect(run()).rejects.toMatchObject({ name: 'AbortError' })
    expect(regrade).not.toHaveBeenCalled()
  })

  it('分析让出执行权后响应取消，原始音符保持不变', async () => {
    const { notes, controller, run } = fixture()
    const before = structuredClone(notes)
    let time = 0
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => (time += 20))
    try {
      const pending = run()
      controller.abort()
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
      expect(notes).toEqual(before)
    } finally {
      clock.mockRestore()
    }
  })
})

describe('主旋律按速度区分短经过音与实际落音', () => {
  it('连续元音里的短暂偏移可合并，仍继承来源风险；更快速度保留独立节奏', async () => {
    const { notes, frames, rhythm, run } = fixture()
    notes[1].start = 0.5
    notes[1].midi = 72
    notes.splice(1, 0, { ...notes[0], start: 0.4, end: 0.5, midi: 70, risk: 'check', review: 'pitch' })
    for (let i = 50; i < 76; i++) frames[i] = { pitch: 72, weight: 0.95, yin: 72 }
    expect(await run()).toMatchObject([
      { start: 0.12, end: 0.5, midi: 69, risk: 'check' },
      { start: 0.5, midi: 72 },
    ])
    rhythm.bpm = 180
    expect(await run()).toHaveLength(3)
    rhythm.bpm = 120
    for (let i = 40; i < 50; i++) frames[i] = { pitch: 70, weight: 0.95, yin: 70 }
    expect(await run()).toHaveLength(3)
  })
  it('音量与高频同步上升时，即使不超过三倍也保留起音', async () => {
    const { notes, lead, run } = fixture()
    for (let i = 6400; i < lead.length; i++) lead[i] *= 2.6
    expect(await run()).toEqual(notes)
  })
  it('换音滞后时保留新起音，在稳定平台之间补记换音', async () => {
    const { notes, frames, run } = fixture(71)
    for (let i = 40; i < 52; i++) frames[i] = { pitch: 69, weight: 0.9, yin: 69 }
    const out = await run()
    expect(out.map((n) => n.midi)).toEqual([69, 69, 71])
    expect(out[1].start).toBe(notes[1].start)
    expect(out[1].end).toBeCloseTo(0.515)
    expect(out[2].start).toBe(out[1].end)
    expect(out[2].end).toBe(notes[1].end)
    frames[42] = undefined
    expect(await run()).toHaveLength(2)
  })
  it('有独立重复句与持续周期支持才校正半音，保留有意变化', async () => {
    const { rhythm, regrade, controller } = fixture()
    const notes: VocalNote[] = []
    const frames: Frames[number][] = []
    for (const offset of [0, 8]) {
      for (let j = 0; j < 7; j++) {
        const start = offset + 0.4 * j,
          midi = 63 + j
        const n: VocalNote = { start, end: start + 0.3, midi }
        grade(n)
        if (offset && j === 3) {
          n.risk = 'check'
          n.midi++
        }
        notes.push(n)
        for (let i = 0; i < 30; i++)
          frames[Math.round(start * 100) + i] = { pitch: midi, yin: midi, weight: 0.96 }
      }
    }
    const lead = new Float32Array(16000 * 11),
      mix = { left: new Float32Array(44100 * 11) }
    const run = () => reduceMelody(notes, frames, lead, mix, 440, rhythm, controller.signal, regrade)
    expect((await run())[10]).toMatchObject({ midi: 66, auto: 'pitch' })
    for (let j = 920; j < 950; j++) frames[j] = { pitch: 67, weight: 0.95, yin: 67 }
    expect((await run())[10].midi).toBe(67)
    expect(notes[10].midi).toBe(67)
  })
})

describe('完整增强混音的时间和频谱证据', () => {
  function runCase(f: ReturnType<typeof fixture>, anchors?: boolean[]) {
    return reduceMelody(
      f.notes,
      f.frames,
      f.lead,
      f.mix,
      440,
      f.rhythm,
      f.controller.signal,
      f.regrade,
      anchors,
    )
  }

  function plateau(f: ReturnType<typeof fixture>, start: number, end: number, midi: number) {
    for (let i = start; i < end; i++) f.frames[i] = { pitch: midi, weight: 0.96, yin: midi }
    for (const signal of [f.lead, f.mix.left]) {
      for (let i = (start * signal.length) / 100; i < (end * signal.length) / 100; i++) {
        const phase = (2 * Math.PI * 440 * 2 ** ((midi - 69) / 12) * i) / signal.length
        signal[i] = 0.14 * Math.sin(phase) + 0.06 * Math.sin(2 * phase) + 0.03 * Math.sin(3 * phase)
      }
    }
  }

  it('快速歌曲保留强拍前后 60 毫秒内的重复起音，移动过的起音沿用原标记', async () => {
    const f = fixture()
    f.rhythm.bpm = 156
    f.rhythm.downbeat = 0.35
    expect(await f.run()).toEqual(f.notes)
    f.rhythm.downbeat = 0.3
    expect(await f.run()).toHaveLength(1)
    expect(await runCase(f, [false, true])).toEqual(f.notes)
    f.rhythm.confidence = 0.15
    f.rhythm.downbeat = 0.4
    expect(await f.run()).toHaveLength(1)
  })

  it('在密集音群内允许远端弱帧，不能跨过起音中心的缺帧', async () => {
    const f = fixture()
    f.rhythm.bpm = 160
    f.notes[0].start = 0.2
    for (const i of [35, 36, 43, 44]) f.frames[i]!.weight = 0.13
    expect(await f.run()).toHaveLength(1)
    f.frames[39] = undefined
    expect(await f.run()).toEqual(f.notes)
  })

  it('两个同音之间的半音平台有独立频谱支持时，两条合并路径均保留起音', async () => {
    const f = fixture()
    plateau(f, 36, 44, 70)
    expect(await f.run()).toHaveLength(2)
  })

  it('分离声部与原音同步支持才能补记半音，不能补造缺帧或把颤音拆开', async () => {
    const f = fixture()
    f.notes.pop()
    f.notes[0].end = 0.76
    plateau(f, 12, 25, 70)
    const original = structuredClone(f.notes)
    const steps = await f.run()
    expect(steps.map((n) => n.midi)).toEqual([70, 69])
    expect(steps[0].start).toBe(0.12)
    expect(steps[0].end).toBe(steps[1].start)
    expect(steps[1].end).toBe(0.76)
    expect(f.notes).toEqual(original)
    plateau(f, 42, 50, 70)
    expect(await f.run()).toHaveLength(1)
    plateau(f, 42, 50, 69)
    f.frames[19] = undefined
    expect(await f.run()).toHaveLength(1)
    plateau(f, 12, 25, 70)
    f.mix.left.fill(0)
    expect(await f.run()).toHaveLength(1)
    f.mix.left.set(fixture().mix.left)
    expect(await f.run()).toHaveLength(1)
  })

  it('人声频谱与周期共同支持才解除边缘偏差，保留高风险和反证', async () => {
    const f = fixture()
    f.notes.pop()
    f.mix.left.fill(0)
    const n = f.notes[0]
    n.risk = 'check'
    n.review = 'pitch'
    for (let i = 12; i < 40; i++) f.frames[i] = { pitch: 68.59, yin: 68.59, weight: 0.95 }
    expect((await f.run())[0].risk).toBe('pass')
    n.risk = 'high'
    expect((await f.run())[0].risk).not.toBe('pass')
    n.risk = 'check'
    f.lead.fill(0)
    expect((await f.run())[0].risk).toBe('check')
    plateau(f, 12, 40, 70)
    for (let i = 12; i < 40; i++) f.frames[i] = { pitch: 68.59, yin: 68.59, weight: 0.95 }
    expect((await f.run())[0].risk).toBe('check')
  })

  it('只挪动有连续两侧和频谱证明的一帧，不能挪动已保护的边界', async () => {
    const f = fixture(71)
    // A short detector lead leaves one clearly supported frame on the wrong side.
    f.frames[40] = { pitch: 69, yin: 69, weight: 0.95 }
    for (let j = 0; j < f.lead.length; j++) {
      const time = j / 16000 - 0.42
      const phase = 2 * Math.PI * 440 * time * (time < 0 ? 1 : 2 ** (2 / 12))
      f.lead[j] = 0.14 * Math.sin(phase) + 0.06 * Math.sin(2 * phase) + 0.03 * Math.sin(3 * phase)
    }
    const out = await f.run()
    expect(out[0].end).toBeCloseTo(0.405, 5)
    expect(out[1].start).toBe(out[0].end)
    expect((await runCase(f, [false, true]))[1].start).toBe(0.4)
    f.frames[43] = undefined
    expect((await f.run())[1].start).toBe(0.4)
  })
})
