import { expect, test } from 'vitest'
import { catalog, edition } from '../src/learning/repertoire'
import { suggested } from '../src/learning/scoreFiles'
import { harp } from '../src/music'
import { fullRest, writtenLength } from '../src/learning/notation'
import { pitch, writtenPitch, type Step } from '../src/learning/score'
import { harmonicaKey } from '../src/learning/harmonicaPractice'
import { targetName, targets } from '../src/learning/follow'
import { layout, readNumbers, flatten, isExtensionDash, pdfNumbers } from '../src/learning/editor'
import { midiParts } from '../src/learning/scoreFiles'
import {
  duration,
  figuresFor,
  figureRhythm,
  harmonicaOffset,
  heldQuarter,
  keyFor,
  numbered,
  performanceSteps,
  pitchName,
} from '../src/learning/notation'

const keys = [
  'C♭4',
  'G♭4',
  'D♭4',
  'A♭4',
  'E♭4',
  'B♭4',
  'F4',
  'C4',
  'G4',
  'D4',
  'A4',
  'E4',
  'B4',
  'F♯4',
  'C♯4',
]
const roots = [59, 66, 61, 68, 63, 70, 65, 60, 67, 62, 69, 64, 71, 66, 61]
const steps = [0, 2, 4, 5, 7, 9, 11]
const event = (midi: number | null, name?: string, fifths = 0, length = 1, offset = 0) =>
  ({
    midi,
    name: name ?? (midi === null ? '休止' : pitchName(midi, fifths)),
    fifths,
    bar: '1',
    start: offset,
    length,
    offset,
    unit: 1,
    slur: '',
    tieIn: false,
    tieOut: false,
  }) satisfies Step

test.each([false, true])('口琴以五孔为中音，吹吸、推键、重复音和末孔保持实际音高 (topD=%s)', (topD) => {
  const shift = harmonicaOffset('harmonica')
  const reed = (hole: number, draw = false, slide = false) => harp({ hole, draw, slide }, topD)
  for (const hole of [1, 5, 9]) {
    const oct = (hole - 5) / 4
    for (const draw of [false, true]) {
      const actual = reed(hole, draw)
      expect(actual).toBe(72 + 12 * oct + (draw ? 2 : 0))
      const written = event(actual - shift)
      expect(numbered(written)).toEqual({ text: draw ? '2' : '1', oct })
      expect(figuresFor([written])[0].tones[0]).toMatchObject({ digit: draw ? '2' : '1', oct })
      expect(performanceSteps([written], shift)[0].midi).toBe(actual)
    }
  }
  for (const hole of [4, 8]) {
    expect(reed(hole)).toBe(reed(hole + 1))
    expect(reed(hole, true, true)).toBe(reed(hole + 1))
  }
  expect(reed(12, true, true)).toBe(topD ? 98 : 96)
  expect(numbered(event(reed(12, true, true) - shift))).toEqual({ text: topD ? '2' : '1', oct: 2 })
  expect(numbered(event(null))).toEqual({ text: '0', oct: 0 })
})

test.each([false, true])('普通谱保留原音位，口琴按第 5 孔实奏并保留等音指法 (topD=%s)', (topD) => {
  const shift = harmonicaOffset('harmonica')
  expect(shift).toBe(12)
  const score = [event(60), event(62), event(null), event(48), event(47), event(86)]
  const before = structuredClone(score)
  const actual = performanceSteps(score, shift)
  expect(actual.map((s) => s.midi)).toEqual([72, 74, null, 60, 59, 98])
  const routes = suggested(actual, topD)
  expect(routes.map((r) => r?.hole)).toEqual([5, 5, undefined, 1, undefined, topD ? 12 : undefined])
  expect(suggested([actual[0]], topD)[0]).toEqual({ hole: 5, draw: false, slide: false })
  expect(suggested([actual[0]], topD, { 0: '4-0-0' })[0]?.hole).toBe(4)
  for (let hole = 1; hole <= 12; hole++)
    for (const draw of [false, true])
      for (const slide of [false, true]) {
        const m = harp({ hole, draw, slide }, topD)
        const written = event(m - shift)
        expect(numbered(written)).toEqual(numbered(event(m), 5))
        expect(performanceSteps([written], shift)[0].midi).toBe(m)
      }
  expect(score).toEqual(before)
  for (const instrument of ['piano', 'guitar', 'voice'] as const)
    for (const octave of [4, 5] as const)
      expect(performanceSteps(score, harmonicaOffset(instrument, octave))).toBe(score)
  expect(performanceSteps(actual, harmonicaOffset('harmonica', 5))).toBe(actual)
})

test('C 调演奏按谱面首调定位中音 1，覆盖全部调号及保留 C5 基准的旧谱', () => {
  for (const tonicOctave of [4, 5] as const)
    for (const [i, root] of roots.entries()) {
      const fifths = i - 7
      const written = root + (tonicOctave - 4) * 12
      const sheet = {
        tonicOctave,
        steps: [event(null, undefined, fifths), event(written, undefined, fifths)],
      }
      const before = structuredClone(sheet)
      const { shift, sounding } = harmonicaKey(sheet)
      expect(sounding).toBe('C5')
      expect(written + shift).toBe(72)
      expect(numbered(sheet.steps[1], tonicOctave)).toEqual({ text: '1', oct: 0 })
      expect(harmonicaKey(sheet, { mode: 'original', semitones: -7 }).shift).toBe(
        tonicOctave === 4 ? 12 : 0,
      )
      for (const topD of [true, false]) {
        const routes = suggested(performanceSteps(sheet.steps, shift), topD)
        expect(routes).toEqual([null, { hole: 5, draw: false, slide: false }])
      }
      expect(sheet).toEqual(before)
    }
})

test('原调、自定义与 C 调演奏保持同一份谱面，转调和选段沿用开头的移调量', () => {
  const first = { ...event(70, 'B♭4', -2), chord: [74, 77], chordNames: ['D5', 'F5'], grace: 69 }
  const sheet = { steps: [first, { ...event(72, 'C5'), start: 1 }] }
  const before = structuredClone(sheet)
  expect(harmonicaKey(sheet)).toEqual({ shift: 2, transpose: -10, written: 'B♭4', sounding: 'C5' })
  const actual = performanceSteps(sheet.steps, 2)
  expect(actual[0]).toMatchObject({
    name: 'C5',
    midi: 72,
    chord: [76, 79],
    chordNames: ['E5', 'G5'],
    grace: 71,
  })
  expect(actual[1]).toMatchObject({ name: 'D5', midi: 74 })
  expect(harmonicaKey(sheet, { mode: 'original', semitones: 0 }).sounding).toBe('B♭5')
  for (let semitones = -24; semitones <= 24; semitones++) {
    const { shift } = harmonicaKey(sheet, { mode: 'custom', semitones })
    const pitch = { harmonicaShift: shift }
    const demo = performanceSteps(sheet.steps, shift)
    expect(shift).toBe(12 + semitones)
    expect(demo[1].midi).toBe(84 + semitones)
    expect(targets(sheet.steps, 1, 1, 80, pitch)[0].midi).toBe(demo[1].midi)
    expect(targetName(first, pitch)).toBe(demo[0].name)
    expect(targetName(sheet.steps[1], pitch)).toBe(demo[1].name)
  }
  expect(sheet).toEqual(before)
  expect(performanceSteps([event(0)], -1)[0]).toMatchObject({ midi: -1, name: 'B-2' })
  expect(performanceSteps([event(127)], 2)[0]).toMatchObject({ midi: 129, name: 'A9' })
})

test('口琴试听同步和弦与倚音，保留谱面拼写、延音和越界提示', () => {
  const step = {
    ...event(61, 'D♭4'),
    chord: [65, 68],
    chordNames: ['F♮4', 'A♭4'],
    grace: 60,
    tieOut: true,
  }
  const before = structuredClone(step)
  expect(performanceSteps([step], 12)[0]).toMatchObject({
    midi: 73,
    name: 'D♭5',
    chord: [77, 80],
    chordNames: ['F♮5', 'A♭5'],
    grace: 72,
    tieOut: true,
  })
  expect(step).toEqual(before)
  const high = performanceSteps([event(127)], 12)
  expect(high[0]).toMatchObject({ midi: 139, name: 'G10' })
  expect(suggested(high, true)).toEqual([null])
})

test('all 15 signatures spell the seven unaltered degrees and reconstruct every MIDI pitch', () => {
  for (const [ix, root] of roots.entries()) {
    const f = ix - 7
    expect(pitchName(root, f)).toBe(keys[ix])
    for (const [i, delta] of steps.entries()) {
      for (const oct of [-2, -1, 0, 1, 2]) {
        const n = event(root + delta + oct * 12, undefined, f)
        expect(numbered(n)).toEqual({ text: String(i + 1), oct })
        expect(numbered(n, 5)).toEqual({ text: String(i + 1), oct: oct - 1 })
      }
    }
    for (let midi = 0; midi <= 127; midi++) {
      const n = event(midi, undefined, f)
      const p = writtenPitch(midi, n.name)
      expect(pitch(p.step, p.alter, p.octave)).toEqual({ midi, name: n.name })
      const { text, oct } = numbered(n)
      const diff = [...text].reduce((s, c) => s + (c === '♯' ? 1 : c === '♭' ? -1 : 0), 0)
      expect(root + steps[Number(text.at(-1)) - 1] + oct * 12 + diff).toBe(midi)
    }
  }
})
test('key-relative alterations respect the letter and cross the B/C boundary as written', () => {
  for (const [midi, name, key, text, oct] of [
    [61, 'D♭4', 0, '♭2', 0],
    [61, 'C♯4', 0, '♯1', 0],
    [60, 'B♯3', 0, '♯7', -1],
    [59, 'C♭4', 0, '♭1', 0],
    [65, 'F♮4', 1, '♭7', -1],
    [70, 'B♭4', -1, '4', 0],
    [71, 'B♮4', -1, '♯4', 0],
    [65, 'E♯4', 6, '7', -1],
    [60, 'D𝄫4', 0, '♭♭2', 0],
  ] as const)
    expect(numbered(event(midi, name, key))).toEqual({ text, oct })
  expect(numbered(event(null))).toEqual({ text: '0', oct: 0 })
})
test('natural after an altered degree is carried across a line only within its bar and octave', () => {
  const seq = [
    event(61, 'D♭4'),
    event(74, undefined, 0, 1, 1),
    event(62, undefined, 0, 1, 2),
    event(62, undefined, 0, 1, 3),
  ]
  expect(figuresFor(seq, 1).map((x) => x.tones[0].accidental)).toEqual(['', '♮', ''])
  expect(figuresFor([seq[0], event(62)], 1)[0].tones[0].accidental).toBe('')
})
test('notes of a chord are stacked high to low regardless of import order', () => {
  const [chord] = figuresFor([{ ...event(67), chord: [48, 73], chordNames: ['C3', 'D♭5'] }])
  expect(chord.tones.map((t) => t.accidental + t.digit + '@' + t.oct)).toEqual(['♭2@1', '5@0', '1@-1'])
})
test('duration notation is independent of beat denominator, tuplet ratio is applied only once', () => {
  for (const length of [2, 3, 4, 6, 7]) {
    for (const midi of [60, null])
      expect(figureRhythm({ ...event(midi), unit: 0.5, length })).toEqual({
        extra: length - 1,
        dots: 0,
        bars: 0,
        override: '',
      })
  }
  for (const [length, base, dots, bars] of [
    [1.5, 4, 1, 0],
    [0.875, 8, 2, 1],
    [0.375, 16, 1, 2],
    [0.03125, 128, 0, 5],
  ]) {
    const n = { ...event(60), length }
    expect(duration(n)).toEqual({ base, dots, quantized: false })
    expect(figureRhythm(n)).toMatchObject({ dots, bars, extra: 0 })
  }
  expect(figureRhythm({ ...event(60), length: 1 / 3, tuplet: 3 })).toMatchObject({ bars: 1, dots: 0 })
  expect(figureRhythm({ ...event(60), length: 2.5 }).override).toBe('2.5♩')
})
test('hold cursor advances from the actual note onset and stays on the last dash at the end', () => {
  const n = { ...event(60), start: 4.75, length: 4, tieIn: true }
  expect([4.75, 5.749, 5.75, 6.75 - 1e-12, 7.75, 8.75].map((t) => heldQuarter(n, t))).toEqual([
    0, 0, 1, 2, 3, 3,
  ])
  expect(heldQuarter({ ...n, start: 8.75 }, 8.75)).toBe(0)
})
test('hold cursor follows written quarters in 6/8 and triplets, excluding rests and undashed notes', () => {
  const six = { ...event(60), unit: 0.5, beats: 6, length: 3 }
  expect([0, 0.5, 1, 1.5, 2, 2.5].map((t) => heldQuarter(six, t))).toEqual([0, 0, 1, 1, 2, 2])
  const triplet = { ...event(60), length: 4 / 3, tuplet: 3 }
  expect(heldQuarter(triplet, 2 / 3)).toBe(1)
  expect(heldQuarter({ ...six, midi: null }, 2)).toBeUndefined()
  for (const length of [0.25, 1, 1.5, 2.5, 9])
    expect(heldQuarter({ ...event(60), length }, 0)).toBeUndefined()
})
test('numeric editor preserves flat, sharp, degree octave, and copied triplet', () => {
  for (const root of [60, 61, 65, 66, 67, 70]) {
    for (const entry of ['b2', '#1', '7,', "1'"]) {
      const [n] = layout(readNumbers(entry, root), 4, 0, keyFor(root))
      expect(numbered(n)).toEqual({
        text: entry.replace('b', '♭').replace('#', '♯').replace(/['',]/g, ''),
        oct: entry.endsWith(',') ? -1 : entry.endsWith("'") ? 1 : 0,
      })
    }
  }
  const triplet = Array.from({ length: 3 }, (_, i) => ({
    ...event(60, undefined, 0, 1 / 3, i / 3),
    tuplet: 3,
  }))
  expect(layout(flatten(triplet), 4, 0).every((n) => n.tuplet === 3)).toBe(true)
  const tied = triplet.map((n, i) => ({ ...n, tieIn: i === 1, tieOut: i === 0 }))
  expect(layout(flatten(tied), 4, 0).map((n) => [n.tuplet, n.tieIn, n.tieOut])).toEqual([
    [3, false, true],
    [3, true, false],
    [3, false, false],
  ])
  expect(() => layout(flatten(tied.slice(0, 2)), 4, 0)).toThrow(/三连音/)
  expect(() => readNumbers('b0', 60)).toThrow()
})
test('数字简谱区分延音、圆滑线、增时线和同音再起', () => {
  const input = '（1～1 | 1） 1 -'
  const draft = readNumbers(pdfNumbers(input), 60)
  expect(draft).toEqual(readNumbers('( 1 ~ 1 1 ) 1 -', 60))
  expect(layout(draft, 4, 0).map((s) => [s.slur, s.tieIn, s.tieOut])).toEqual([
    ['连奏起', false, true],
    ['连奏', true, false],
    ['连奏止', false, false],
    ['', false, true],
    ['', true, false],
  ])
  expect(readNumbers('1~1~1', 60).map((n) => !!n.tieIn)).toEqual([false, true, true])
  for (const bad of ['1~2', '1~0', '0~0', '~1', '1~~1', '1~', "1~1'"])
    expect(() => readNumbers(bad, 60)).toThrow(/延音线/)
  for (const bad of ['(1)', '(1 1', '1 1)', '(1 0 1)', '((1 1))'])
    expect(() => readNumbers(bad, 60)).toThrow(/圆滑线/)
})

test('增时线可紧跟音符、连续输入或用空格分隔，每条增加一拍', () => {
  for (const dash of ['-', '－', '–', '—', '−', '‐', '‑', '﹣']) {
    expect(isExtensionDash(dash)).toBe(true)
    expect(readNumbers('1' + dash, 60)).toEqual(readNumbers('1:2', 60))
    expect(readNumbers('1' + dash.repeat(2), 60)).toEqual(readNumbers('1 - -', 60))
  }
  for (const key of ['', '--', '1-', '_', '~', 'ArrowLeft']) expect(isExtensionDash(key)).toBe(false)
  expect(readNumbers("（#1':0.5- 2—）｜3-~3-- 0-", 60)).toEqual(
    readNumbers("(#1':1.5 2:2) | 3:2~3:3 0:2", 60),
  )
  expect(() => readNumbers('12-', 60)).toThrow('无法读取')
  expect(() => readNumbers('1:-2', 60)).toThrow()
  expect(() => readNumbers('1' + '-'.repeat(256), 60)).toThrow('单音不能超过 256 拍')
})

test('增时线缺少前音时提示写法并定位原始横线', () => {
  expect(() => readNumbers('-', 60)).toThrow(/增时线.*1-/)
  expect(() => readNumbers('1--｜\r\n  2～－2', 60)).toThrow(
    expect.objectContaining({ start: 10, end: 11, message: expect.stringContaining('第 2 行第 5 列') }),
  )
  expect(() => readNumbers('1（-2 3）', 60)).toThrow('增时线')
})

test('MIDI conductor key signature and mid-note changes retain sounding pitch, time and ties', () => {
  const track = (data: number[]) => [77, 84, 114, 107, 0, 0, 0, data.length, ...data]
  const header = [77, 84, 104, 100, 0, 0, 0, 6, 0, 1, 0, 2, 0, 96]
  const meta = track([0, 255, 89, 2, 255, 0, 96, 255, 89, 2, 1, 0, 0, 255, 47, 0])
  const note = track([0, 144, 70, 90, 129, 64, 128, 70, 0, 0, 255, 47, 0])
  const [part] = midiParts(new Uint8Array([...header, ...meta, ...note]))
  expect(part.steps[0]).toMatchObject({ midi: 70, name: 'B♭4', length: 1, fifths: -1, tieOut: true })
  expect(part.steps[1]).toMatchObject({ midi: 70, length: 1, fifths: 1, tieIn: true })
})

test('a whole-measure rest follows the written meter and irregular lengths retain their labels', () => {
  const rest = { ...event(null), length: 3, beats: 6, unit: 0.5 }
  expect(fullRest(rest)).toBe(true)
  expect(fullRest({ ...rest, offset: 0.5 })).toBe(false)
  expect(fullRest({ ...rest, beats: 8 })).toBe(false)
  expect(writtenLength(2.5)).toBe('2.5')
  expect(writtenLength(1 / 3)).toBe('1/3')
})

test.each(catalog)(
  'all layers agree with sounding MIDI throughout the supplied public-domain edition $id',
  (item) => {
    const notes = edition(item).steps
    const labels = figuresFor(notes)
    const positions = [suggested(notes, false), suggested(notes, true)]
    for (const [i, n] of notes.entries()) {
      if (n.midi === null) continue
      const p = writtenPitch(n.midi, n.name)
      expect(pitch(p.step, p.alter, p.octave).midi).toBe(n.midi)
      const t = labels[i].tones[0]
      const delta = [...t.accidental].reduce((v, c) => v + (c === '♯' ? 1 : c === '♭' ? -1 : 0), 0)
      expect(roots[7 + item.f] + t.oct * 12 + steps[+t.digit - 1] + delta).toBe(n.midi)
      positions.forEach((routes, index) => {
        const reed = routes[i]
        if (reed) expect(harp(reed, !!index)).toBe(n.midi)
        else expect(n.midi! < 60 || n.midi! > (index ? 98 : 97)).toBe(true)
      })
    }
  },
)
