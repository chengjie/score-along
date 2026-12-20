import { describe, expect, it, vi } from 'vitest'
import { decode, encode } from '../src/learning/archive'
import { catalog, edition } from '../src/learning/repertoire'
import type { Step } from '../src/learning/score'
import { rate } from '../src/learning/tape'
import type { Phrase } from '../src/learning/vocal'
import {
  fmtTime,
  lastVocalSong,
  registerFits,
  setupFor,
  shiftedSteps,
  totalGrade,
  validSongSetup,
  validVocalResult,
  vocalMinutes,
  vocalRange,
  type LineGrade,
  type VocalEntry,
  type VocalResult,
} from '../src/learning/vocalSession'
import { vocalShift } from '../src/learning/vocalShift'
import { copyInput, sliceAudio } from '../src/learning/vocalTransport'

// The transport's playback dependency reads browser storage at module load.
vi.mock('../src/learning/demo', () => ({ prepareDemo: vi.fn() }))

const tone: Step = {
  bar: '1',
  start: 0,
  offset: 0,
  length: 1,
  midi: 69,
  name: 'A4',
  unit: 1,
  tieIn: false,
  tieOut: false,
  slur: '',
  beats: 4,
  fifths: 0,
}
const rest: Step = { ...tone, midi: null, name: '休止' }
const sheet = edition(catalog[0])
const phrases: Phrase[] = [
  { start: 0, end: 1, left: 0, right: 0, text: '第 1 句' },
  { start: 1, end: 4, left: 1, right: 3, text: '第 2 句' },
]
function line(index: number, score: number | null): LineGrade {
  const { start, end } = phrases[index]
  return {
    index,
    start,
    end,
    score,
    pitch: 89,
    rhythm: 90,
    duration: 91,
    stability: 92,
    coverage: 93,
    bias: -3,
    onsetMs: -50,
    earlyMs: 175,
    slideCents: 43,
    vibratoHz: 5.2,
    tips: [],
  }
}
function run(changes: Partial<VocalResult> = {}): VocalEntry {
  const vocal: VocalResult = {
    sheet: sheet.id,
    layout: 'legacy',
    bpm: sheet.bpm,
    a4: 440,
    register: 'lower',
    transpose: 2,
    mode: 'song',
    guide: 'staff',
    start: 0,
    end: 4,
    lines: [line(0, 80), line(1, 100)],
    trace: [
      [0, 59.21],
      [1000, null],
      [3999, 59.13],
    ],
    ...changes,
  }
  return {
    id: 'run',
    time: 1,
    kind: 'activity',
    name: '歌唱练习',
    instrument: 'voice',
    target: 'vocal',
    detail: '',
    score: totalGrade(vocal.lines),
    duration: Math.round((vocal.end - vocal.start) * 1000),
    vocal,
  }
}

describe('歌唱目标和音域', () => {
  it('低八度和移调叠加，谱面同步更新音名、倚音和调号，源谱不变', () => {
    const source = { ...tone, grace: 68, chord: [72], chordNames: ['C5'] }
    const [note, silence] = shiftedSteps([source, rest], vocalShift('lower', 2))
    expect(note).toMatchObject({ midi: 59, name: 'B3', grace: 58, fifths: 2 })
    expect(note.chord).toBeUndefined()
    expect(note.chordNames).toBeUndefined()
    expect(silence).toMatchObject({ midi: null, name: '休止' })
    expect(shiftedSteps([tone], -12)[0]).toMatchObject({ midi: 57, name: 'A3', fifths: 0 })
    expect(source).toEqual({ ...tone, grace: 68, chord: [72], chordNames: ['C5'] })
  })
  it('限制最低、最高音和倚音，休止符不缩减可选音域', () => {
    expect(registerFits([rest, { ...tone, midi: 12 }], -12)).toBe(true)
    expect(registerFits([{ ...tone, midi: 11 }], -12)).toBe(false)
    expect(registerFits([{ ...tone, midi: 115 }], 12)).toBe(true)
    expect(registerFits([{ ...tone, midi: 116 }], 12)).toBe(false)
    expect(registerFits([{ ...tone, grace: 11 }], -12)).toBe(false)
    expect(registerFits([tone], 0.5)).toBe(false)
  })
  it('建议按有声时长加权，覆盖率相同时优先原谱、整八度或最小移调', () => {
    const range = vocalRange([tone, { ...tone, midi: 81, length: 3 }, { ...rest, length: 8 }], 56, 70)!
    expect(range).toMatchObject({ min: 69, max: 81, best: -12 })
    expect(range.fit(0)).toBe(25)
    expect(range.fit(range.best)).toBe(100)
    expect(vocalRange([tone], 55, 70)?.best).toBe(0)
    expect(vocalRange([tone], 62, 67)?.best).toBe(-2)
    expect(vocalRange([{ ...tone, grace: 11 }], 56, 60)?.best).toBe(-9)
    expect(vocalRange([rest], 48, 72)).toBeNull()
  })
})

describe('本次演唱反馈', () => {
  it('总分按句长加权，漏唱占时长，全部未检出时不记分', () => {
    expect(totalGrade(run().vocal.lines)).toBe(95)
    expect(totalGrade([line(0, 80), line(1, null)])).toBe(20)
    expect(totalGrade([line(1, null)])).toBeNull()
    expect(totalGrade([])).toBeNull()
  })
  it('显示演唱进度时向下取整，负值从零开始', () => {
    expect(fmtTime(-1)).toBe('00:00')
    expect(fmtTime(121.999)).toBe('02:01')
  })
})

describe('歌唱录音时间轴', () => {
  it('在非零起点录音中按绝对时间截取半开区间，越界和倒序不会取到其他乐句', () => {
    const data = Int16Array.of(1, 2, 3, 4, 5)
    const cut = (from: number, to: number) =>
      Array.from(sliceAudio(data, 8, 8 + from / rate, 8 + to / rate))
    expect(cut(1, 4)).toEqual([2, 3, 4])
    expect(cut(-10, 2)).toEqual([1, 2])
    expect(cut(3, 20)).toEqual([4, 5])
    expect(cut(-10, -2)).toEqual([])
    expect(cut(6, 10)).toEqual([])
    expect(cut(4, 1)).toEqual([])
  })
  it('输入按音频时钟写入，裁掉预备拍和尾部，跳过的时段保留静音', () => {
    const out = new Int16Array(6)
    copyInput(out, Float32Array.of(-1, 1, -1), rate, -1 / rate)
    copyInput(out, Float32Array.of(2, -2, 0.2), rate, 4 / rate)
    expect(Array.from(out)).toEqual([32767, -32767, 0, 0, 32767, -32767])
  })
  it('44.1 kHz 分块输入与连续输入的 22.05 kHz 降采样结果相同', () => {
    const input = Float32Array.from({ length: 128 }, (_, i) => i / 128)
    const all = new Int16Array(64),
      split = new Int16Array(64)
    copyInput(all, input, rate * 2, 0)
    copyInput(split, input.subarray(0, 64), rate * 2, 0)
    copyInput(split, input.subarray(64), rate * 2, 32 / rate)
    const expected = Int16Array.from({ length: 64 }, (_, i) =>
      Math.round(((2 * i + 0.5) * 32767) / 128),
    )
    expect(all).toEqual(expected)
    expect(split).toEqual(expected)
  })
})

describe('歌唱偏好和旧版备份兼容', () => {
  const setup = {
    ...setupFor(sheet),
    register: 'lower' as const,
    transpose: 2,
    offset: -0.35,
    lrc: '[00:00.00]第 1 句\n[00:01.00]第 2 句',
  }
  const local = { [lastVocalSong]: sheet.id, [vocalMinutes]: '10' }
  const archive = (row = run(), config = setup) =>
    encode({
      core: {
        version: 1,
        attempts: [],
        preferences: {
          a4: 440,
          topD: false,
          tolerance: 25,
          low: 48,
          high: 72,
          minutes: 5,
          tone: 'auto',
          dynamics: 'normal',
        },
      },
      local,
      items: [sheet, config, row],
      banks: [],
    })
  it('歌曲设置、歌词、成绩、音高轨迹和练习偏好完整恢复，不附带录音', async () => {
    expect(setupFor(sheet)).toMatchObject({
      id: 'vs-' + sheet.id,
      sheet: sheet.id,
      bpm: sheet.bpm,
      lrc: '',
      offset: 0,
      register: 'original',
      transpose: 0,
    })
    const record = run()
    const data = await decode(archive(record))
    expect(data.local).toEqual(local)
    expect(data.items).toHaveLength(3)
    expect(data.items.slice(1)).toEqual([setup, record])
    expect(data.items.some((r) => r.kind === 'tape')).toBe(false)
  })
  it('允许最长曲目编号的派生键，拒绝不匹配的歌曲设置', async () => {
    const key = 'a'.repeat(128)
    const long = { ...setup, sheet: key, id: 'vs-' + key }
    expect((await decode(archive(run(), long))).items[1]).toEqual(long)
    await expect(decode(archive(run(), { ...long, id: 'vs-other' }))).rejects.toThrow()
  })
  it('拒绝异常设置、超长歌词、错误乐器和无效分数', async () => {
    for (const patch of [
      { bpm: 29 },
      { bpm: 201 },
      { transpose: 0.5 },
      { transpose: -13 },
      { sheet: '' },
      { offset: 61 },
      { lrc: '文'.repeat(200001) },
    ])
      expect(validSongSetup({ ...setup, ...patch })).toBe(false)
    await expect(decode(archive(run(), { ...setup, transpose: 13 }))).rejects.toThrow()
    await expect(decode(archive({ ...run(), instrument: 'piano' }))).rejects.toThrow()
    const record = run()
    const invalid = { ...record.vocal, lines: [line(0, 101), line(1, 99)] }
    await expect(decode(archive({ ...record, vocal: invalid }))).rejects.toThrow()
  })
  it('拒绝缺失、越界、重复和乱序的分句以及无效分项', () => {
    const { vocal } = run()
    const first = line(0, 80),
      second = line(1, 90)
    for (const lines of [
      [],
      [null],
      [second, first],
      [first, { ...second, index: 0 }],
      [first, { ...second, start: 0.9 }],
      ...[
        { score: undefined },
        { score: -1 },
        { index: -1 },
        { pitch: 101 },
        { rhythm: NaN },
        { tips: [42] },
        { vibratoHz: '5' },
        { start: -1 },
        { end: 5 },
        { end: 0 },
      ].map((patch) => [{ ...first, ...patch }]),
    ])
      expect(validVocalResult({ ...vocal, lines } as VocalResult), JSON.stringify(lines)).toBe(false)
    expect(validVocalResult({ ...vocal, lines: [line(0, null), second] })).toBe(true)
  })
  it('仍能校验旧版全曲考核的备份', () => {
    expect(validVocalResult(run({ mode: 'exam', guide: 'exam' }).vocal)).toBe(true)
  })
  it('拒绝可疑轨迹与未知模式，单句时间允许毫秒舍入', () => {
    const { vocal } = run({
      start: 1.0004,
      end: 3.9996,
      mode: 'phrase',
      lines: [{ ...line(1, 90), start: 1.0004, end: 3.9996 }],
      trace: [
        [1000, 59],
        [4000, null],
      ],
    })
    expect(validVocalResult(vocal)).toBe(true)
    for (const patch of [
      { mode: 'other' },
      { guide: ['staff'] },
      { guide: 'constructor' },
      { a4: NaN },
      { register: 'unknown' },
      { start: 4 },
      { end: 602 },
    ])
      expect(validVocalResult({ ...vocal, ...patch } as VocalResult), JSON.stringify(patch)).toBe(false)
    for (const trace of [
      [[998, 58]],
      [[4002, 59]],
      [
        [1200, 58],
        [1100, 59],
      ],
      [
        [1200, 58],
        [1200, 59],
      ],
      [[1500, -1]],
      [[1500.2, 58]],
      [[1200, 128]],
      [[1200, Infinity]],
      [[1200]],
      [null],
      Array(25001).fill([2000, 55]),
    ])
      expect(
        validVocalResult({ ...vocal, trace } as VocalResult),
        JSON.stringify(trace.slice(0, 2)),
      ).toBe(false)
  })
})
