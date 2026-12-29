import { expect, it } from 'vitest'
import { makeSteps } from '../src/learning/phrasing'
import { recordingMeasures, recordingSteps, review } from '../src/learning/review'
import type { Sheet } from '../src/learning/scoreFiles'
import { encodeAudio, rate, type Tape } from '../src/learning/tape'

// Each window contains only the same isolated A4 calibration tone.
function recording(seconds: number, ...windows: [number, number][]): Tape {
  const pcm = Int16Array.from({ length: Math.round(rate * seconds) }, (_, i) =>
    windows.some(([from, to]) => i >= from * rate && i < to * rate)
      ? 4000 * Math.sin((i * 2 * Math.PI * 440) / rate)
      : 0,
  )
  return {
    kind: 'tape',
    id: 't',
    title: '单音录音',
    time: 1,
    bpm: 60,
    start: 0,
    audio: encodeAudio(pcm),
    expires: 0,
    star: false,
    note: '',
  }
}
function sheet(steps: Sheet['steps']): Sheet {
  return {
    kind: 'sheet',
    id: 's',
    name: '单音测试',
    time: 1,
    bpm: 60,
    category: '',
    star: false,
    marks: [],
    steps,
  }
}

it('口琴录音只对原关联谱使用保存的音区，旧录音复评仍按原谱音高', () => {
  const score = sheet(makeSteps([[57, 1]]))
  const tape = { ...recording(1.05, [0, 1]), sheet: score.id }
  const shifted = { ...tape, harmonicaShift: 12 }
  expect(review(tape, score, 440, 25).notes[0].issues).toContain('错音')
  expect(review(shifted, score, 440, 25).score).toBe(100)
  expect(recordingSteps(shifted, score)[0]).toMatchObject({ midi: 69, name: 'A4' })
  expect(recordingSteps(shifted, { ...score, id: 'other' })).toBe(score.steps)
  expect(score.steps[0]).toMatchObject({ midi: 57, name: 'A3' })
})

it('移调后的口琴录音按本次实奏音高复评，报告按实际半音数标注', () => {
  const tape = { ...recording(1.05, [0, 1]), sheet: 's' }
  for (const [harmonicaShift, description] of [
    [2, '比谱面高 2 个半音'],
    [-3, '比谱面低 3 个半音'],
    [12, '比谱面高八度'],
  ] as const) {
    const shifted = { ...tape, harmonicaShift }
    const score = sheet(makeSteps([[69 - harmonicaShift, 1]]))
    expect(recordingSteps(shifted, score)[0]).toMatchObject({ midi: 69, name: 'A4' })
    const result = review(shifted, score, 440, 25)
    expect(result.score).toBe(100)
    expect(result.text).toContain(description)
  }
})

it('高速十六分音符保存为 22050 Hz 录音后仍逐音评估，包括同音重奏', () => {
  const melody = [60, 62, 64, 65, 67, 67, 71, 72]
  const bpm = 180
  const duration = 15 / bpm
  let phase = 0
  const pcm = Int16Array.from({ length: Math.ceil(rate * melody.length * duration) }, (_, i) => {
    const t = i / rate
    const pitch = melody[Math.floor(t / duration)]
    phase += (2 * Math.PI * 440 * 2 ** ((pitch - 69) / 12)) / rate
    return t % duration < duration - 0.018 ? 6000 * Math.sin(phase) : 0
  })
  const t = { ...recording(1), bpm, audio: encodeAudio(pcm) }
  const r = review(t, sheet(makeSteps(melody.map((m) => [m, 0.25]))), 440, 25)
  expect(r.notes.map((n) => n.issues)).toEqual(melody.map(() => []))
  expect(r.score).toBe(100)
  expect(r.text).toContain('音准 8/8 · 起音 8/8 · 时值 8/8')
})

it('rebases recording time at the selected measure but preserves score positions and pickup labels', () => {
  const steps = makeSteps(
    [
      [null, 1],
      [69, 1],
      [69, 1],
    ],
    1,
  )
  steps[0].bar = '0'
  steps[2].bar = steps[1].bar
  expect(recordingMeasures(steps)).toEqual([
    { index: 0, name: '第 0 小节' },
    { index: 1, name: '第 2 小节' },
    { index: 2, name: '第 2 小节 · 第 2 次' },
  ])
  const tape = { ...recording(1.4, [0.6, 1.3]), start: 0.3 }
  const r = review(tape, sheet(steps), 440, 30, 1)
  expect(r.notes).toHaveLength(1)
  expect(r.commentary.focus).toEqual({ index: 1, left: 1, right: 1 })
  expect(r.errors[0].detail).toContain('第 2 小节 · 0.30 秒')
  expect(r.errors[0].detail).toContain('拖拍')
  expect(r.text).toContain('从第 2 小节开始 · 首拍 0.30 秒')
  expect(r.text).toContain('演奏点评 · ' + r.commentary.title)
  expect(r.text).toContain(r.commentary.observation)
  expect(r.text).toContain(r.commentary.suggestion)
  expect(r.excerpt.from).toBeCloseTo(0.05)
  expect(r.excerpt.to).toBeCloseTo(1.4)
  expect(steps[1].start).toBe(1)
})

it('counts a tie once and skips a tie cut off by the recording boundary', () => {
  const s = sheet(
    makeSteps(
      [
        [69, 1],
        [69, 1],
      ],
      1,
    ),
  )
  s.steps[0].tieOut = s.steps[1].tieIn = true
  const r = review(recording(2.1, [0, 1]), s, 440, 30)
  expect(r.commentary.focus).toEqual({ index: 0, left: 0, right: 1 })
  expect(r.errors).toHaveLength(1)
  expect(r.errors[0].detail).toContain('时值短')
  expect(r.errors[0].to).toBeCloseTo(2.1)
  expect(r.text).toContain('目标音 1 个')
  expect(() => review(recording(1.2, [0, 1]), s, 440, 30)).toThrow(/没有完整音符/)
})

it('only counts pauses inside a written sustain, never a notated rest', () => {
  const tape = recording(3, [0, 1], [2, 3])
  const spaced = sheet(
    makeSteps([
      [69, 1],
      [null, 1],
      [69, 1],
    ]),
  )
  const r = review(tape, spaced, 440, 30)
  expect(r.gaps).toHaveLength(0)
  expect(r.errors).toHaveLength(0)
  expect(r.text).toContain('目标音 2 个')
  expect(review(tape, sheet(makeSteps([[69, 3]])), 440, 30).gaps).toHaveLength(1)
})

it('keeps early attacks but ignores audio entirely before the first beat', () => {
  const s = sheet(makeSteps([[69, 1]]))
  const r = review({ ...recording(1.5, [0.3, 1.4]), start: 0.5 }, s, 440, 30)
  expect(r.onset).toBeLessThan(-145)
  expect(r.notes[0].issues).toContain('抢拍')
  expect(() => review({ ...recording(1.5, [0, 0.4]), start: 0.5 }, s, 440, 30)).toThrow(/未检测/)
})

it('includes a late final release in the excerpt without admitting new sounds after the score', () => {
  const s = sheet(makeSteps([[69, 1]]))
  const r = review(recording(2, [0, 1.5], [1.7, 2]), s, 440, 30)
  expect(r.release).toBeGreaterThan(400)
  expect(r.notes[0].issues).toEqual(['时值长'])
  expect(r.commentary.suggestion).toContain('数满 1 拍就收音')
  expect(r.commentary.suggestion).not.toContain('下一音')
  expect(r.excerpt.to).toBeGreaterThan(1.5)
  expect(r.text).toContain('回听片段')
})

it('asks for synchronization instead of reporting a score from sparse input', () => {
  const s = sheet(
    makeSteps([
      [69, 1],
      [69, 1],
      [69, 1],
    ]),
  )
  const r = review(recording(3, [0, 0.9]), s, 440, 30)
  expect(r.commentary.check).toBe(true)
  expect(r.release).toBeNull()
  expect(r.text).not.toMatch(/本段 \d+ 分|漏音/)
  expect(r.text).toContain('首拍')
})

it('rejects silence, rests alone, invalid speed, and a start inside a measure', () => {
  const s = sheet(
    makeSteps([
      [69, 1],
      [69, 1],
    ]),
  )
  const tape = recording(2)
  expect(() => review(tape, s, 440, 30)).toThrow(/未检测/)
  expect(() => review(tape, sheet(makeSteps([[null, 1]])), 440, 30)).toThrow(/只有休止/)
  expect(() => review({ ...tape, bpm: 0 }, s, 440, 30)).toThrow(/速度/)
  expect(() => review(tape, s, 440, 30, 1)).toThrow(/位置/)
})
