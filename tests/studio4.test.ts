import { expect, it } from 'vitest'
import { trends, mastery, periodSummary } from '../src/learning/growth'
import type { Event } from '../src/learning/path'
import { catalog, edition } from '../src/learning/repertoire'
import { keyboardEvents, chordName, guitarTab } from '../src/learning/ensemble'
import { review, splice } from '../src/learning/review'
import { encodeAudio, rate, type Tape } from '../src/learning/tape'
import { makeSteps } from '../src/learning/phrasing'
import { detectStaff } from '../src/learning/scan'
import { layout, toXml } from '../src/learning/editor'
import { suggested, routeKey } from '../src/learning/scoreFiles'
import { position } from '../src/learning/harpDrills'
import { hands } from '../src/learning/hands'
import type { PerformanceRow } from '../src/learning/follow'
const sheet = edition(catalog[0])
it('tracks formal practice across days, distinguishes overdue skills and filters dates', () => {
  const now = +new Date(2026, 11, 15, 12)
  const history = Array.from({ length: 6 }, (_, i): Event => ({
    name: '节拍',
    id: String(i),
    score: i < 3 ? 60 : 90,
    time: now - i * 1000,
    instrument: 'theory',
    duration: 60000,
    action: { target: 'rhythm' },
  }))
  expect(trends(history, now)[0].delta).toBe(-30)
  expect(periodSummary(history, now, true, false, 10)).toContain('6 / 10')
  expect(periodSummary(history, now, true, true, 10)).toContain('0 / 10')
  const r = {
    time: now,
    score: 88,
    sheet: sheet.id,
    left: 0,
    right: sheet.steps.length - 1,
    instrument: 'voice',
    bpm: 88,
    mode: '背谱考核',
  } as PerformanceRow
  const paired = [r, { ...r, time: now - 86400000 }]
  expect(mastery(sheet, paired, 'voice', 88, now).days).toBe(2)
  expect(mastery(sheet, paired, 'voice', 90, now).count).toBe(0)
  expect(mastery(sheet, paired, 'voice', 88, now + 20 * 86400000).state).toContain('两周')
})
it('merges MIDI attacks across voices, recognizes inversions, separates both hand directions and decodes tablature', () => {
  expect(chordName([64, 67, 72])).toContain('第一转位')
  expect(chordName([60, 63, 67])).toContain('小三')
  const keys = keyboardEvents(
    {
      ...sheet,
      steps: [{ ...sheet.steps[0], chord: [64] }],
      parts: [{ name: 'two', bpm: 70, steps: [{ ...sheet.steps[0], midi: 67 }] }],
    },
    true,
  )
  expect(keys).toEqual([{ notes: [60, 64, 67], start: 0 }])
  expect(hands('反向双手', false).at(-1)?.notes).toEqual([48, 72])
  expect(guitarTab(sheet, 'standard', -12).every((a) => a?.length)).toBe(true)
})
it('carries lyrics, grace and chord pitches through transposition, with explicit locks before habits', () => {
  const data = layout(
    [{ midi: 60, chord: [64, 67], grace: 62, length: 1, expression: '<mp>', lyric: 'A&B' }],
    4,
    2,
  )
  const xml = toXml(data, 80)
  expect(data[0].chord).toEqual([66, 69])
  expect(xml).toContain('&lt;mp&gt;')
  expect(xml).toContain('A&amp;B')
  const steps = makeSteps([[72, 1]])
  const preferred = routeKey(position(4))
  expect(suggested(steps, false, {}, { 72: preferred })[0]).toEqual(position(4))
  expect(suggested(steps, false, { 0: routeKey(position(3)) }, { 72: preferred })[0]).toEqual(
    position(3),
  )
})
it('detects staff geometry at different scales and maps bass and treble separately', () => {
  for (const d of [10, 16]) {
    const w = 400,
      h = 180,
      p = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (
          (y >= 52 && y <= 52 + 4 * d && (y - 52) % d === 0) ||
          ((x - 90) / (0.66 * d)) ** 2 + ((y - 52 - 4 * d) / (0.44 * d)) ** 2 <= 1 ||
          (x >= 90 + 0.5 * d && x <= 90 + 0.65 * d && y >= 52 + d && y <= 52 + 4 * d)
        )
          p[(y * w + x) * 4 + 3] = 255
      }
    expect(detectStaff(p, w, h).map((s) => s.midi)).toEqual([64])
    expect(detectStaff(p, w, h, true).map((s) => s.midi)).toEqual([43])
  }
})
it('detects wrong notes and timing from single-note fixtures, preserves original on cuts', () => {
  const audio = Int16Array.from({ length: rate * 2 }, (_, i) =>
    i > rate * 0.22 && i < rate * 0.94 ? 4000 * Math.sin((i * 2 * Math.PI * 440) / rate) : 0,
  )
  const t = { title: 'check', time: 1, start: 0, bpm: 60, audio: encodeAudio(audio) } as Tape
  const r = review(
    t,
    {
      ...sheet,
      steps: makeSteps([
        [60, 1],
        [60, 1],
      ]),
    },
    440,
    30,
  )
  expect(r.notes[0].issues).toEqual(expect.arrayContaining(['错音', '拖拍']))
  expect(r.notes[1].issues).toContain('漏音')
  expect(splice(audio, 0.25, 0.75, true)).toHaveLength(1.5 * rate)
  expect(splice(audio, 0.25, 0.75, false)).toHaveLength(0.5 * rate)
  expect(audio).toHaveLength(rate * 2)
})
