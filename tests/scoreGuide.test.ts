import { it, expect } from 'vitest'
import { pianoLayout, pianoNotes } from '../src/learning/piano'
import { label, fingerings } from '../src/music'
import {
  bookmarkFlags,
  playableShift,
  fretFor,
  pianoKey,
  singingGuide,
  noteGuide,
  scoreMark,
} from '../src/learning/scoreGuide'
import {
  readDisplay,
  readInstrument,
  readLyrics,
  readMiniGuides,
  storeMiniGuide,
  storeDisplay,
  storeInstrument,
} from '../src/learning/reading'
import type { Step } from '../src/learning/score'
import { GUITAR_TUNINGS } from '../src/utils/guitarTunings'

function step(midi: number | null): Step {
  return {
    midi,
    name: midi === null ? '休止' : label(midi),
    bar: '1',
    length: 1,
    unit: 1,
    start: 0,
    offset: 0,
    tieIn: false,
    tieOut: false,
    slur: '',
  }
}

it('按练习对象恢复独立的谱种和缩放，兼容旧版口琴偏好', () => {
  const old = { zoom: 135, lines: [true, false] }
  const harmonica = { ...old, lines: [true, false, true] }
  let data = JSON.stringify(old)
  expect(readInstrument(data)).toBe('harmonica')
  expect(readDisplay(data, 'harmonica')).toEqual(harmonica)
  expect(readDisplay(data, 'guitar')).toEqual({ zoom: 100, lines: [true, false, true] })
  data = storeInstrument(data, 'voice')
  data = storeDisplay(data, 'voice', { zoom: 175, lines: [false, true, false] }, false)
  data = storeDisplay(data, 'piano', { zoom: 80, lines: [true, true, false] }, true)
  expect(readInstrument(data)).toBe('voice')
  expect(readDisplay(data, 'voice')).toEqual({ zoom: 175, lines: [false, true, false] })
  expect(readDisplay(data, 'piano')).toEqual({ zoom: 80, lines: [true, true, false] })
  expect(readLyrics(data)).toBe(false)
  expect(readDisplay(data, 'harmonica')).toEqual(harmonica)
  expect(readDisplay(data)).toEqual(old)
})
it('未设置或损坏的显示选项使用乐器默认值', () => {
  expect(readDisplay(null, 'harmonica').lines).toEqual([false, true, true])
  expect(readDisplay(null, 'voice').lines).toEqual([false, true, true])
  expect(readDisplay(null, 'piano').lines).toEqual([true, false, true])
  expect(readInstrument('{"instrument":"__proto__"}')).toBe('harmonica')
  expect(readInstrument('{')).toBe('harmonica')
  expect(readDisplay('{"voice":{"lines":[false,false,false]}}', 'voice').lines).toEqual([
    false,
    true,
    true,
  ])
  expect(readLyrics(null)).toBe(true)
})
it('兼容旧钢琴键盘开关，三种迷你乐器独立于谱层和缩放保存', () => {
  const defaults = { piano: true, guitar: true, harmonica: true }
  expect(readMiniGuides(null)).toEqual(defaults)
  expect(readMiniGuides('{')).toEqual(defaults)
  const display = { zoom: 120, lines: [false, false, true] }
  let data = JSON.stringify({ piano: { keyboard: false } })
  expect(readMiniGuides(data)).toEqual({ ...defaults, piano: false })
  data = storeMiniGuide(data, 'harmonica', false)
  data = storeDisplay(data, 'harmonica', display, true)
  data = storeDisplay(data, 'piano', display, true)
  data = storeInstrument(data, 'guitar')
  expect(readMiniGuides(data)).toEqual({ piano: false, guitar: true, harmonica: false })
  data = storeMiniGuide(data, 'guitar', false)
  data = storeDisplay(data, 'guitar', { zoom: 80, lines: [true, true, false] }, true)
  data = storeMiniGuide(data, 'piano', true)
  expect(readMiniGuides(data)).toEqual({ piano: true, guitar: false, harmonica: false })
  expect(readInstrument(data)).toBe('guitar')
  expect(readDisplay(data, 'piano')).toEqual(display)
  expect(readDisplay(data, 'harmonica')).toEqual(display)
  expect(readDisplay(data, 'guitar').zoom).toBe(80)
})
it('从 A0 起按白键等宽排满，黑键位于两白键之间，中央 C 是第 40 键', () => {
  const { keys, whiteCount } = pianoLayout(pianoNotes)
  expect(whiteCount).toBe(52)
  expect(keys).toHaveLength(88)
  const black = [
    2,
    ...Array.from({ length: 7 }, (_, i) => [5, 7, 10, 12, 14].map((k) => k + i * 12)).flat(),
  ]
  let whites = 0
  keys.forEach((key, i) => {
    const dark = black.includes(i + 1)
    expect(key).toEqual({ midi: 21 + i, number: i + 1, black: dark, offset: whites })
    if (!dark) whites++
  })
  expect(keys[39]).toEqual({ midi: 60, number: 40, black: false, offset: 23 })
  expect(keys[87].offset).toBe(51)
})
it('钢琴使用 88 键序号，区分白键、黑键和音域外', () => {
  expect(pianoKey(21)).toEqual({ number: 1, black: false })
  expect(pianoKey(60)).toEqual({ number: 40, black: false })
  expect(pianoKey(61)).toEqual({ number: 41, black: true })
  expect(pianoKey(108)).toEqual({ number: 88, black: false })
  expect(pianoKey(null)).toBeUndefined()
  expect(pianoKey(60.5)).toBeUndefined()
  expect(pianoKey(20)).toBeUndefined()
  expect(pianoKey(109)).toBeUndefined()
  expect(noteGuide(step(61), 'piano')).toBe('第 41 键 · 黑键')
  expect(noteGuide(step(null), 'piano')).toBe('休止')
})
it('六线谱按标准调弦和实际声高选择最低可用品位', () => {
  const open = GUITAR_TUNINGS.standard.midi
  for (let m = 40; m <= 84; m++) {
    const f = fretFor(m)!
    expect(open[6 - f.string] + f.fret).toBe(m)
    expect(f.fret).toBe(Math.min(...open.filter((o) => o <= m).map((o) => m - o)))
    expect(f.fret).toBeLessThanOrEqual(20)
  }
  expect(fretFor(39)).toBeUndefined()
  expect(fretFor(85)).toBeUndefined()
  expect(noteGuide(step(40), 'guitar')).toBe('6 弦 · 空弦')
  expect(noteGuide(step(60), 'guitar')).toBe('2 弦 · 1 品')
})
it('视唱保留原谱并提示实际目标，包含低八度、移调与自由八度', () => {
  const source = step(69)
  expect(singingGuide(69, -12)).toEqual({ syllable: 'La', target: 'A3' })
  expect(noteGuide(source, 'voice', -12)).toBe('La · 实唱 A3')
  expect(singingGuide(69, 3, true)).toEqual({ syllable: 'Do', target: 'C' })
  expect(source.midi).toBe(69)
})
it('口琴谱只在启用时提示实奏孔位，区分推键、休止与越界', () => {
  expect(noteGuide(step(60), 'harmonica')).toBe('')
  expect(noteGuide(step(null), 'harmonica', 0, false, null)).toBe('')
  expect(noteGuide(step(86), 'harmonica', 0, false, null)).toBe('超出口琴音域')
  expect(noteGuide(step(86), 'harmonica', 0, false, fingerings(98, true)[0])).toBe(
    '12 孔 · 吸气 · 按下推键',
  )
})
it('口琴旧偏好补入口琴谱开关，保留缩放、单层显示和主动关闭的选择', () => {
  for (const [before, after] of [
    [
      [false, false, true],
      [false, false, true],
    ],
    [
      [true, true],
      [true, true, true],
    ],
    [
      [false, true],
      [false, true, true],
    ],
    [
      [true, false, false],
      [true, false, false],
    ],
    [
      [false, false],
      [false, true, true],
    ],
    [
      [false, false, false],
      [false, true, true],
    ],
  ]) {
    const voice = { zoom: 110, lines: [true, true, true], lyrics: false }
    const old = JSON.stringify({ lines: before, zoom: 150, voice })
    const value = readDisplay(old, 'harmonica')
    expect(value).toEqual({ lines: after, zoom: 150 })
    const saved = storeDisplay(old, 'harmonica', value, true)
    expect(JSON.parse(saved)).toEqual({ lines: after, zoom: 150, voice })
    expect(readDisplay(saved, 'harmonica')).toEqual(value)
  }
})

it('按乐器显示谱面标注，区分原指法、和弦与自动键位、弦品', () => {
  const s = { ...step(60), fingering: 4, harmony: 'Cmaj7' }
  expect(scoreMark(s, 'piano')).toBe('4 指')
  expect(scoreMark(s, 'guitar')).toBe('Cmaj7')
  expect(noteGuide(s, 'piano')).toBe('谱面 4 指 · 第 40 键 · 白键')
  expect(noteGuide(s, 'guitar')).toBe('谱面 Cmaj7 · 推荐 2 弦 · 1 品')
  expect(scoreMark({ ...s, fingering: 0 }, 'piano')).toBe('')
  expect(scoreMark({ ...step(null), fingering: 1 }, 'piano')).toBe('')
  expect(noteGuide({ ...step(null), harmony: 'C/E' }, 'guitar')).toBe('谱面 C/E · 休止')
  expect(scoreMark({ ...step(60), chord: [64] }, 'guitar')).toBe('')
})
it('换气点只在视唱和口琴谱面显示，不替代钢琴或吉他标注', () => {
  const s = { ...step(60), lyric: '测', fingering: 1, harmony: 'C' }
  for (const kind of ['voice', 'harmonica'] as const) {
    expect(scoreMark(s, kind)).toBe('')
    expect(scoreMark(s, kind, true)).toBe('换气')
  }
  expect(scoreMark(s, 'piano', true)).toBe('1 指')
  expect(scoreMark(s, 'guitar', true)).toBe('C')
})

it('书签只标记选段起点，同一起点保留多条批注且兼容没有难点标记的旧书签', () => {
  const old = { name: '一段', left: 3, right: 4, bpm: 88, loop: true }
  const flags = bookmarkFlags([
    old,
    { ...old, name: '换气', memo: '第一拍前', difficult: true, right: 8 },
    { ...old, name: '全段', left: 1 },
  ])
  expect(flags[1]).toEqual({ text: '书签 · 全段', difficult: false })
  expect(flags[3]).toEqual({ text: '书签 · 一段 ／ 难点 · 换气 · 第一拍前', difficult: true })
  expect(flags[4]).toBeUndefined()
})

it('按实际可用簧片校验整首主旋律，优先八度，不改变音高或休止', () => {
  const fit = (notes: (number | null)[], topD = false) =>
    playableShift(notes.map(step), (midi) => fingerings(midi, topD).length > 0)
  expect(fit([null])).toBe(0)
  expect(fit([60, 97])).toBe(0)
  expect(fit([98])).toBe(-12)
  expect(fit([98], true)).toBe(0)
  expect(fit([60, 98])).toBeUndefined()
  expect(fit([60, 98], true)).toBe(0)
  expect(fit([55, null, 74])).toBe(12)
  expect(fit([55, 90])).toBe(5)
  expect(fit([47, 61])).toBe(24)
  expect(fit([35])).toBeUndefined()
  // The recommendation is a delta from the current transposition. The
  // resulting custom value must remain in [-24, 24].
  expect(playableShift([step(32)], (midi) => midi >= 60, -24)).toBe(36)
  expect(playableShift([step(59)], (midi) => midi >= 60, 24)).toBeUndefined()
  // A pair of endpoints may both fit while an intermediate pitch is unavailable.
  const notes = [60, 62, 64].map(step)
  expect(playableShift(notes, (midi) => midi >= 60 && midi <= 65 && midi !== 62)).toBe(1)
  expect(notes.map((n) => n.midi)).toEqual([60, 62, 64])
})
