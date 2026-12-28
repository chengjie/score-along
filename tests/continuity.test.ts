import { expect, test } from 'vitest'
import { readLab, restoreAtlas, restoreDesk } from '../src/learning/continuity'
import { rhythmReplay } from '../src/learning/rhythm'
import { timeline } from '../src/learning/path'
import { vocalReport } from '../src/learning/musicianship'

test('keeps the selected fingering, tuning and notation settings across restarts', () => {
  const desk = {
    instrument: 2,
    tuning: 'dropD',
    other: 38,
    reed: { hole: 12, draw: true, slide: true },
  }
  expect(restoreDesk(JSON.stringify(desk))).toEqual(desk)
  const atlas = { instrument: 2, tonic: 8, tuning: 'openG' }
  expect(restoreAtlas(JSON.stringify(atlas))).toEqual({ ...atlas, target: 60 })
  expect(restoreDesk(JSON.stringify({ ...desk, other: 108 })).other).toBe(60)
  expect(restoreDesk(JSON.stringify({ ...desk, instrument: 1, other: 108 })).other).toBe(108)
})
test('both the virtual piano and note atlas restore every A0–C8 key and reject invalid targets', () => {
  for (let midi = 21; midi <= 108; midi++) {
    expect(restoreDesk(JSON.stringify({ instrument: 1, other: midi })).other).toBe(midi)
    expect(restoreAtlas(JSON.stringify({ instrument: 1, target: midi })).target).toBe(midi)
  }
  for (const midi of [20, 109, 21.5, '21', null, undefined]) {
    expect(restoreDesk(JSON.stringify({ instrument: 1, other: midi })).other).toBe(60)
    expect(restoreAtlas(JSON.stringify({ instrument: 1, target: midi })).target).toBe(60)
  }
  for (const instrument of [0, 2]) {
    expect(restoreDesk(JSON.stringify({ instrument, other: 21 })).other).toBe(60)
    expect(restoreAtlas(JSON.stringify({ instrument, target: 21 })).target).toBe(21)
  }
})
test('invalid context never restores invalid pitches or arbitrary instrument keys', () => {
  for (const bad of [
    '[]',
    'null',
    'bad',
    JSON.stringify({ tuning: 'wrong', instrument: -1, other: 999, reed: { hole: 13 }, tonic: 12 }),
  ]) {
    expect(restoreDesk(bad)).toEqual(restoreDesk(null))
    expect(restoreAtlas(bad)).toEqual(restoreAtlas(null))
  }
})
test('the log restores ear seeds including zero, plus singing keys and scales', () => {
  const voice = vocalReport(
    Array.from({ length: 21 }, (_, i) => ({ ms: i * 60, midi: 56, db: -24 })),
    1,
    56,
    1,
    8000,
    25,
  )!
  const events = timeline(
    [],
    [
      { id: 'ear', time: 2, duration: 2000, mode: 0, seed: 0, score: 0, kind: 'ear', choice: 'C' },
      { ...voice, time: 1 },
    ],
  )
  expect(events[0].action).toEqual({ target: 'ear', index: 0, seed: 0 })
  expect(events[1].action).toEqual({ target: 'sing', index: 1, voice: { root: 56, scale: 1 } })
})
test('validates historical meter, pattern and speed before opening the rhythm room', () => {
  expect(rhythmReplay('3/4 切分 106 BPM')).toEqual({ meter: '3/4', pattern: '切分', bpm: 106 })
  for (const value of [
    undefined,
    '',
    '3/4 切分 241 BPM',
    '3/4 切分 99 BPM 7',
    '3/4 constructor 99 BPM',
    '1/1 三连音 80 BPM',
  ])
    expect(rhythmReplay(value)).toBeUndefined()
})

test('feedback prioritizes onset, stable input and ending before pitch direction', async () => {
  const { practiceTip } = await import('../src/learning/trace')
  const report = { onsetMs: 80, spread: 5, pauseMs: 0, segments: [-35, -40, -32] }
  expect(practiceTip(report, 25, false)).toContain('升高')
  expect(practiceTip({ ...report, onsetMs: 420 }, 25, false)).toContain('提示')
  expect(practiceTip({ ...report, pauseMs: 200 }, 25, false)).toContain('进度')
  expect(practiceTip({ ...report, segments: [0, 4, 40] }, 25, false)).toContain('尾音')
})

test('restores listening and voice settings only within valid exercises', () => {
  const echo = { type: 'echo', mode: 8, seed: 0, length: 6, delta: 10 }
  const singing = { type: 'sing', mode: 1, root: 65, scale: 1 }
  expect(readLab(JSON.stringify(echo), 5)).toEqual(echo)
  expect(readLab(JSON.stringify(singing), 6)).toEqual(singing)
  expect(readLab(JSON.stringify({ ...echo, delta: 0 }), 5)).toBeUndefined()
  expect(readLab(JSON.stringify({ ...singing, root: 120 }), 6)).toBeUndefined()
  expect(readLab(JSON.stringify(echo), 6)).toBeUndefined()
  expect(readLab('broken', 5)).toBeUndefined()
})
