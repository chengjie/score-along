import { describe, it, expect } from 'vitest'
import { foregroundNotes } from '../src/learning/vocalForeground'
import type { VocalNote } from '../src/learning/vocalImport'

const note = (start: number, end: number, midi = 69): VocalNote => ({ start, end, midi, risk: 'check' })
const pcm = (rate: number, hz: number, volume: (t: number) => number = () => 0.25) =>
  Float32Array.from(
    { length: rate },
    (_, i) => volume(i / rate) * Math.sin((2 * Math.PI * hz * i) / rate),
  )
const curve = (pitch: (i: number) => number) =>
  Array.from({ length: 100 }, (_, i) => ({ pitch: pitch(i), weight: 0.9, yin: pitch(i) }))
const voice = pcm(16000, 440)
const mix = { left: pcm(44100, 440) }
const ns = [note(0, 0.4), note(0.4, 0.5, 70), note(0.5, 1)]
const flutter = curve((i) => (i < 40 || i >= 50 ? 69 : 69 + 0.6 * Math.sin(((i - 40) * Math.PI) / 10)))

describe('主旋律前景与短装饰音', () => {
  it('同一元音的短促颤音碎片合为一音，不改变原唱细节', () => {
    const saved = structuredClone(ns)
    const result = foregroundNotes(ns, flutter, voice, mix)
    expect(result).toEqual([{ ...note(0, 1), auto: 'timing' }])
    expect(ns).toEqual(saved)
  })
  it('受保护的同音起音保留，邻近的普通接缝仍可合并', () => {
    const notes = [note(0, 0.3), note(0.3, 0.6), note(0.6, 1)]
    const flat = curve(() => 69)
    expect(foregroundNotes(notes, flat, voice, mix, 440, (t) => t === 0.6)).toEqual([
      { ...note(0, 0.6), auto: 'timing' },
      notes[2],
    ])
  })
  it('装饰音入口或回到主音的起音受保护时保留两个接缝', () => {
    for (const time of [0.4, 0.5]) {
      expect(foregroundNotes(ns, flutter, voice, mix, 440, (t) => t === time)).toEqual(ns)
    }
  })
  it('同音的短碎片和持续长音要求波形跨接缝仍然周期连续，使用当前基准音', () => {
    const flat = curve(() => 69)
    for (const join of [0.2, 0.5]) {
      const notes = [note(0, join), note(join, 1)]
      for (const a4 of [415, 440, 466]) {
        const sustained = pcm(16000, a4)
        expect(foregroundNotes(notes, flat, sustained, mix, a4)).toEqual([
          { ...note(0, 1), auto: 'timing' },
        ])
      }
      const resumed = pcm(16000, 440, (t) => (t < join - 0.02 || t >= join ? 0.25 : 0.06))
      const different = pcm(16000, 440, (t) => (t < join ? 0.25 : -0.25))
      for (const signal of [resumed, different])
        expect(foregroundNotes(notes, flat, signal, mix)).toEqual(notes)
      const missing = flat.map((f, i) => (i === join * 100 ? undefined : f))
      expect(foregroundNotes(notes, missing, voice, mix)).toEqual(notes)
      const rest = [note(0, join - 0.01), notes[1]]
      expect(foregroundNotes(rest, flat, voice, mix)).toEqual(rest)
    }
  })
  it('连续上滑和下滑按跨越两侧音高的时刻分界', () => {
    for (const dir of [-1, 1]) {
      const notes = [ns[0], note(0.4, 0.5, 69 + dir), note(0.5, 1, 69 + 3 * dir)]
      const slide = curve((i) => 69 + dir * Math.min(3, Math.max(0, (i - 40) * 0.3)))
      const out = foregroundNotes(notes, slide, voice, mix)
      expect(out).toEqual([
        { ...note(0, 0.45), auto: 'timing' },
        { ...note(0.45, 1, 69 + 3 * dir), auto: 'timing' },
      ])
    }
  })
  it('保留真实短转音、同音再发音、重新起音、八度、缺帧和休止', () => {
    const held = curve((i) => (i >= 40 && i < 50 ? 70 : 69))
    expect(foregroundNotes(ns, held, voice, mix)).toEqual(ns)
    const missing = flutter.map((f, i) => (i === 44 ? undefined : f))
    expect(foregroundNotes(ns, missing, voice, mix)).toEqual(ns)
    const attack = pcm(16000, 440, (t) => (t >= 0.38 && t < 0.4 ? 0.02 : 0.25))
    expect(foregroundNotes(ns, flutter, attack, mix)).toEqual(ns)
    for (const mid of [note(0.4, 0.5, 69), note(0.4, 0.5, 81), note(0.41, 0.5, 70)]) {
      const notes = [ns[0], mid, ns[2]]
      expect(foregroundNotes(notes, flutter, voice, mix)).toEqual(notes)
    }
  })
  it('只移除孤立、偏侧、低能量且缺少音高支持的声音，保留同等音量的主唱和弱起', () => {
    const isolated = [note(0, 0.2), note(0.45, 0.55), note(0.8, 1)]
    const weak = pcm(16000, 440, (t) => (t >= 0.44 && t < 0.56 ? 0.02 : 0.25))
    const stereo = { ...mix, right: pcm(44100, 230) }
    const absent = curve(() => 69).map((f) => ({ ...f, weight: 0.23 }))
    expect(foregroundNotes(isolated, absent, weak, stereo)).toEqual([isolated[0], isolated[2]])
    for (const channels of [
      mix,
      { ...mix, right: mix.left },
      { ...mix, right: mix.left.map((x) => x * 0.1) },
    ])
      expect(foregroundNotes(isolated, absent, weak, channels)).toEqual(isolated)
    expect(
      foregroundNotes(
        isolated,
        curve(() => 69),
        weak,
        stereo,
      ),
    ).toEqual(isolated)
    const pickup = [isolated[0], isolated[1], note(0.57, 1)]
    expect(foregroundNotes(pickup, absent, weak, stereo)).toEqual(pickup)
  })
})
