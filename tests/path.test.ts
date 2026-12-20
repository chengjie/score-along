import { describe, it, expect } from 'vitest'
import { topics, study } from '../src/learning/curriculum'
import {
  examIds,
  gradeExam,
  calendar,
  stats,
  route,
  timeline,
  profiles,
  type Event,
} from '../src/learning/path'
import { encode, decode } from '../src/learning/archive'
import { pack } from '../src/capture/bank'
const now = +new Date(2024, 2, 4, 12)
const sample = (day: number) => ({ time: +new Date(2024, 2, day, 10) }) as Event
describe('learning overview', () => {
  it('counts local days, Monday and leap year boundaries', () => {
    const items = [4, 4, 3, 2, 0].map(sample)
    const result = stats(items, now)
    expect(result.streak).toBe(3)
    expect(result.counts).toEqual([2, 2, 4])
    expect(stats(items.slice(2), now).streak).toBe(2)
    expect(stats([sample(0)], now).streak).toBe(0)
    expect(calendar(2024, 1, items).cells[28].count).toBe(1)
    expect(calendar(2024, 2, items).pad).toBe(4)
  })
  it('places a learner in the missed topic, then prioritizes due review', () => {
    const ids = examIds(-1, 1)
    expect(ids.map((n) => topics[n].level)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    const exam = gradeExam(
      -1,
      ids,
      ids.map((id, i) => topics[id].options[Number(i === 2)]),
      900,
    )
    expect(exam.score).toBe(88)
    expect(route([exam], [], 'piano', now)[0].action.index).toBe(ids[2])
    const miss = study(6, topics[6].options[1], undefined, now, 3000)
    expect(route([exam, miss], [], 'piano', now)[0].action.index).toBe(6)
    expect(examIds(7, 1)).toEqual([28, 29, 30, 31])
    expect(() => gradeExam(0, [1], [], 0)).toThrow()
  })
  it('does not grade unscored range tests, limits averages to five', () => {
    const rows = [0, 1, 2, 3, 4, 5].map(
      (i) => ({ instrument: 'voice', name: '音阶', score: i < 5 ? 70 : 100, duration: 1000 }) as Event,
    )
    const profile = profiles([...rows, { ...rows[0], score: null }]).find((p) => p.id === 'voice')!
    expect(profile.count).toBe(7)
    expect(profile.scored).toBe(6)
    expect(profile.skills[0].mean).toBe(70)
  })
})
const ids = examIds(0, 1)
const exam = gradeExam(
  0,
  ids,
  ids.map((id) => topics[id].answer),
  600,
)
const archive = {
  core: {
    version: 1 as const,
    preferences: {
      a4: 440,
      topD: false,
      tolerance: 25,
      low: 48,
      high: 72,
      minutes: 5,
      tone: 'auto' as const,
      dynamics: 'normal' as const,
    },
    attempts: [],
  },
  local: { 'studio.target.0': '4' },
  items: [exam],
  banks: [{ id: 'sample', source: pack({ id: 'sample', name: 'test', topD: true, slots: [] }, []) }],
}
describe('archive', () => {
  it('writes ScoreAlong backups and restores legacy banks without rewriting the checksummed payload', async () => {
    const current = encode(archive)
    expect(JSON.parse(current).format).toBe('ScoreAlong.Full')
    const legacy = encode({
      ...archive,
      banks: archive.banks.map(({ id, source }) => ({
        id,
        source: source.replace('ScoreAlong.Harp', 'MusicStudio.Harp'),
      })),
    }).replace('ScoreAlong.Full', 'MusicStudio.Full')
    expect(await decode(legacy)).toEqual(await decode(current))
    await expect(decode(legacy.replace('MusicStudio.Harp', 'ScoreAlong.Harp'))).rejects.toThrow()
    await expect(decode(legacy.replace('MusicStudio.Full', 'Unknown.Full'))).rejects.toThrow()
    await expect(decode(legacy.replace('"version":1', '"version":2'))).rejects.toThrow()
  })
  it('round trips exams, goals and bank identities', async () => {
    const out = await decode(encode(archive))
    expect(
      timeline(
        [],
        out.items.filter((i) => i.kind === 'exam'),
      )[0].score,
    ).toBe(100)
    expect(out.banks[0].topD).toBe(true)
    expect(out.local).toEqual(archive.local)
  })
  it('fails on checksum mismatch, untrusted settings, bad records or duplicates', async () => {
    await expect(decode(encode(archive).replace('studio.target', 'studio.broken'))).rejects.toThrow()
    for (const change of [
      { local: { 'studio.updates': '1' } },
      { items: [exam, exam] },
      { items: [{ ...exam, ids: [-1, 1, 2, 3] }] },
      { banks: [{ id: 'sample', source: '{}' }] },
    ])
      await expect(decode(encode({ ...archive, ...change }))).rejects.toThrow()
  })
})
it('uses the latest assessment of each topic', () => {
  const missed = gradeExam(
    0,
    ids,
    ids.map((id) => topics[id].options[id === 2 ? 1 : 0]),
    600,
  )
  expect(route([missed], [], 'theory', now)[0].action.index).toBe(2)
  expect(route([missed, { ...exam, time: missed.time + 100 }], [], 'theory', now)[0].action.index).toBe(
    0,
  )
})
