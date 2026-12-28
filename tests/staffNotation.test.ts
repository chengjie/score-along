import { describe, expect, it } from 'vitest'
import { scoreMeter } from '../src/learning/scoreMeter'
import { duration, figureRhythm } from '../src/learning/notation'
import { makeSteps } from '../src/learning/phrasing'
import { pitch, type Step } from '../src/learning/score'
import {
  beatLabel,
  numberBeams,
  staffArcs,
  staffChunks,
  staffRhythm,
  staffSpellings,
} from '../src/learning/staffNotation'

function slot(offset: number, change: Partial<Step> = {}): Step {
  return {
    ...pitch('F', 0, 4),
    bar: '1',
    start: offset,
    offset,
    length: 1,
    unit: 1,
    beats: 4,
    tieIn: false,
    tieOut: false,
    slur: '',
    ...change,
  }
}

describe('简谱和五线谱的连线', () => {
  it('共用一个端点的两条圆滑线分别绘制，同音只在有延音标记时连接', () => {
    const row = [
      slot(0, { slur: '连奏起', tieOut: true }),
      slot(1, { slur: '连奏止起', tieIn: true }),
      slot(2, { slur: '连奏' }),
      slot(3, { slur: '连奏止' }),
    ]
    expect(staffArcs(row)).toEqual({
      ties: [{ from: 0, to: 1 }],
      slurs: [
        { from: 0, to: 1 },
        { from: 1, to: 3 },
      ],
    })
    expect(staffArcs(row.slice(1, 2))).toEqual({
      ties: [{ from: -1, to: 0 }],
      slurs: [
        { from: -1, to: 0 },
        { from: 0, to: 1 },
      ],
    })
    expect(staffArcs(row.slice(2, 3)).slurs).toEqual([{ from: -1, to: 1 }])
  })
})

describe('五线谱音位与临时记号', () => {
  it('调号适用于所有八度，临时记号按音位保留到本小节末，换谱号不重置', () => {
    const f = (index: number, alter = 0, octave = 4) =>
      slot(index, { fifths: 1, ...pitch('F', alter, octave) })
    const steps = [f(0, 1), f(1), f(2, 1, 5), f(3), f(4, 1), f(5), f(0)]
    steps[3].clef = 'alto'
    const all = staffSpellings(steps, 0, steps.length)
    expect(all.map((s) => s.heads[0].accidental)).toEqual([
      undefined,
      'n',
      undefined,
      undefined,
      '#',
      'n',
      'n',
    ])
    for (let first = 0; first < steps.length; first++) {
      expect(staffSpellings(steps, first, steps.length)).toEqual(all.slice(first))
    }
    expect(staffSpellings(steps, 0, 1, true)[0].heads[0].accidental).toBe('#')
  })
  it('跨行调号还原取自前一小节；保留显式还原号及重升、重降', () => {
    const steps = [
      slot(0, { fifths: -2, ...pitch('B', -1, 4) }),
      slot(0, { name: 'F♮4' }),
      slot(1, pitch('F', 2, 4)),
      slot(2, pitch('F', -2, 4)),
      slot(3),
    ]
    const row = staffSpellings(steps, 1, 5)
    expect(row[0].cancel).toBe(-2)
    expect(row.map((s) => s.heads[0].accidental)).toEqual(['n', '##', 'bb', 'n'])
    expect(row[0].continued).toBe(false)
    expect(row[0].continues).toBe(true)
  })
  it('延音跨小节不重复升号，也不改变本小节后续音符的临时记号', () => {
    const sharp = pitch('F', 1, 4)
    const steps = [
      slot(3, { ...sharp, tieOut: true }),
      slot(0, { ...sharp, tieIn: true }),
      slot(1, sharp),
      slot(2, sharp),
      slot(3),
    ]
    const rest = staffSpellings(steps, 1, steps.length)
    expect(rest.map((s) => s.heads[0].accidental)).toEqual([undefined, '#', undefined, 'n'])
  })
  it('按谱线位置排列和弦，保留延音主音下标，临时记号跟随各自的音位', () => {
    const steps = [
      slot(0, { chord: [70, 61], chordNames: ['B♭4', 'D♭4'] }),
      slot(1, pitch('D', 0, 4)),
      slot(2, pitch('B', -1, 4)),
      slot(3, { midi: null }),
    ]
    const marks = staffSpellings(steps, 0, 4)
    expect(marks[0].heads).toEqual([
      { key: 'd/4', accidental: 'b' },
      { key: 'f/4', accidental: undefined },
      { key: 'b/4', accidental: 'b' },
    ])
    expect(marks[0].main).toBe(1)
    expect(marks[1].heads[0].accidental).toBe('n')
    expect(marks[2].heads[0].accidental).toBeUndefined()
    expect(marks[3].heads).toEqual([])
  })
})

describe('五线谱分组', () => {
  it('单行十音边界不拆开连续三连音，多行与单行的符杠组相同', () => {
    const steps = Array.from({ length: 12 }, (_, i) => slot(i / 3, { length: 1 / 3, tuplet: 3 }))
    const groups = staffChunks(steps, false)
    expect(groups.map((g) => g.length)).toEqual([9, 3])
    const beams = (row: boolean) =>
      staffChunks(steps, row).flatMap((g) =>
        staffRhythm(steps, g).map((b) => [g[b.from], b.to - b.from, b.triple]),
      )
    expect(beams(true)).toEqual(beams(false))
    expect(beams(false)).toEqual([
      [0, 3, true],
      [3, 3, true],
      [6, 3, true],
      [9, 3, true],
    ])
  })
  it('换行后按原拍位连符杠，复拍子按附点拍分组', () => {
    const steps = Array.from({ length: 6 }, (_, i) => slot(i / 2, { beats: 6, unit: 0.5, length: 0.5 }))
    const groups = (g: number[]) => staffRhythm(steps, g).map((b) => b.to - b.from)
    expect(groups([0, 1, 2, 3, 4, 5])).toEqual([3, 3])
    expect(groups([2, 3, 4, 5])).toEqual([1, 3])
    steps.forEach((s) => {
      s.unit = 1
      s.beats = 3
    })
    expect(groups([1, 2, 3, 4, 5])).toEqual([1, 2, 2])
  })
  it('重复小节号和非零拍位开始的新小节不可合并成三连音', () => {
    const steps = [1, 2, 1, 2].map((i) => slot(i, { tuplet: 3 }))
    expect(staffChunks(steps, false)).toEqual([
      [0, 1],
      [2, 3],
    ])
    expect(staffChunks(steps, true)).toEqual([
      [0, 1],
      [2, 3],
    ])
  })
  it('十六分音符分页避开拍内符杠', () => {
    const steps = Array.from({ length: 16 }, (_, i) => slot(i / 4, { length: 0.25 }))
    expect(staffChunks(steps, false).map((g) => g.length)).toEqual([8, 8])
  })
  it('不完整的首小节按弱起位置对齐符杠，独立音型从第一拍开始', () => {
    const steps = [0, 0.5, 1].map((i) => slot(i, { length: 0.5 }))
    const sizes = () => staffRhythm(steps, [0, 1, 2]).map((b) => b.to - b.from)
    expect(sizes()).toEqual([2, 1])
    steps.push(slot(0, { start: 1.5, bar: '2' }))
    expect(sizes()).toEqual([1, 2])
  })
})

describe('简谱减时线', () => {
  function fragments(steps: Step[]) {
    return staffChunks(steps, true).flatMap((group) =>
      numberBeams(steps, group).map(({ first, last, level }) => [group[first], group[last], level]),
    )
  }
  const eighth = (i: number, change: Partial<Step> = {}) => slot(i / 2, { length: 0.5, ...change })
  it('按拍连接弱起和完整小节，附点四分音符后的单个八分音符保留短线', () => {
    expect(
      fragments([
        eighth(0, { bar: '0' }),
        eighth(1, { bar: '0' }),
        slot(0, { start: 1, length: 1.5 }),
        eighth(3, { start: 2.5 }),
        eighth(4, { start: 3 }),
        eighth(5, { start: 3.5 }),
        slot(3, { start: 4 }),
      ]),
    ).toEqual([
      [0, 1, 0],
      [3, 3, 0],
      [4, 5, 0],
    ])
  })
  it('同拍各层按连续时值合并，附点与混合时值不改变线数', () => {
    const slots = [0.75, 0.25, 0.5, 0.25, 0.25, 0.25, 0.5, 0.25]
    let pos = 0
    const seq = slots.map((length) => {
      const n = slot(pos, { length })
      pos += length
      return n
    })
    expect(fragments(seq)).toEqual([
      [0, 1, 0],
      [1, 1, 1],
      [2, 4, 0],
      [3, 4, 1],
      [5, 7, 0],
      [5, 5, 1],
      [7, 7, 1],
    ])
  })
  it('遇休止先断开，三连音和复拍子分别分组', () => {
    const six = Array.from({ length: 6 }, (_, i) => eighth(i, { beats: 6, unit: 0.5 }))
    expect(fragments(six)).toEqual([
      [0, 2, 0],
      [3, 5, 0],
    ])
    six[1].midi = null
    expect(fragments(six)).toEqual([
      [0, 0, 0],
      [1, 1, 0],
      [2, 2, 0],
      [3, 5, 0],
    ])
    expect(
      fragments(Array.from({ length: 6 }, (_, i) => slot(i / 6, { length: 1 / 6, tuplet: 3 }))),
    ).toEqual([
      [0, 2, 0],
      [0, 2, 1],
      [3, 5, 0],
      [3, 5, 1],
    ])
  })
  it('换行保留原拍位，连线不跨小节', () => {
    const seq = Array.from({ length: 8 }, (_, i) => eighth(i))
    expect(numberBeams(seq, [1, 2, 3])).toEqual([
      { first: 0, last: 0, level: 0 },
      { first: 1, last: 2, level: 0 },
    ])
    expect(fragments([...seq, eighth(0, { bar: '2', start: 4 })])).toEqual([
      [0, 1, 0],
      [2, 3, 0],
      [4, 5, 0],
      [6, 7, 0],
      [8, 8, 0],
    ])
  })
})

describe('拍位和时值', () => {
  it('同一小节可以有五个音符，五线谱、简谱和节拍器仍然都走四拍', () => {
    const lengths = [1, 1, 1, 0.75, 0.25, 2, 0.5, 0.5, 0.5, 0.5, 2, 2]
    const steps = makeSteps(lengths.map((length) => [60, length]))
    steps[5].tieOut = steps[6].tieIn = true
    const groups = staffChunks(steps, true)
    expect(groups.map((g) => g.length)).toEqual([5, 5, 2])
    for (const g of groups) {
      const stave = g.map((i) => {
        const { base, dots } = duration(steps[i])
        return (4 / base) * (2 - 1 / 2 ** dots)
      })
      const numbered = g.map((i) => {
        const { bars, dots, extra, override } = figureRhythm(steps[i])
        expect(override).toBe('')
        return (2 - 1 / 2 ** dots) / 2 ** bars + extra
      })
      expect(stave).toEqual(numbered)
      expect(stave.reduce((a, b) => a + b, 0)).toBe(4)
      const meter = scoreMeter(steps, g[0], g.at(-1)!)
      expect(meter.ticks(0, 4, 1).map((t) => t.beat)).toEqual([1, 2, 3, 4])
    }
    expect(beatLabel(steps, 3)).toBe('第 4 拍内')
    expect(beatLabel(steps, 4)).toBe('第 4 拍内')
    expect(beatLabel(steps, 6)).toBe('第 3 拍内')
    expect(beatLabel(steps, 10)).toBe('第 1–2 拍')
    expect(beatLabel(steps, 11)).toBe('第 3–4 拍')
  })
  it('弱起沿用完整拍号的末拍，6/8 的拍位按八分音符计', () => {
    const steps = [
      slot(0, { bar: '0' }),
      slot(0, { start: 1, beats: 6, unit: 0.5, length: 1.5 }),
      slot(1.5, { start: 2.5, beats: 6, unit: 0.5, length: 1.5 }),
    ]
    expect(beatLabel(steps, 0)).toBe('第 4 拍')
    expect(beatLabel(steps, 1)).toBe('第 1–3 拍')
    expect(beatLabel(steps, 2)).toBe('第 4–6 拍')
  })
})
