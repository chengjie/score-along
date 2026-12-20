import { describe, expect, it } from 'vitest'
import { makeSteps } from '../src/learning/phrasing'
import { remapRange, remapSheet, reviseScore, type ScoreChange } from '../src/learning/scoreRevision'
import type { Sheet } from '../src/learning/scoreFiles'

const pulses = (n: number) => makeSteps(Array.from({ length: n }, () => [60, 1]))
const edit = (i: number, length: number, midi: number | null = 60) =>
  new Map<number, ScoreChange>([[i, { length, midi }]])

describe('谱面修订', () => {
  it('改音高按原调拼写，保留标记和原始时间，不改原谱', () => {
    const source = pulses(2)
    Object.assign(source[0], { fifths: -2, fingering: 3, lyric: '校', dynamic: 'p', slur: '连奏起' })
    const original = structuredClone(source)
    const result = reviseScore(source, edit(0, 1, 61))
    expect(result.steps[0]).toMatchObject({
      name: 'D♭4',
      midi: 61,
      lyric: '校',
      dynamic: 'p',
      slur: '连奏起',
    })
    expect(result.steps[0].fingering).toBeUndefined()
    expect(result.steps[1]).toEqual(source[1])
    expect(result.origins).toEqual([0, 1])
    expect(reviseScore(source, new Map()).steps).toEqual(original)
    expect(source).toEqual(original)
  })

  it('跨小节自动分割，延音保留和弦，起音标注仅出现一次', () => {
    const source = pulses(5)
    const marks = {
      lyric: '测',
      fingering: 1,
      harmony: 'C',
      dynamic: 'p',
      expression: 'test',
      grace: 60,
      ornament: 'turn',
      tempo: 80,
    }
    Object.assign(source[3], { ...marks, chord: [64], chordNames: ['E4'], slur: '连奏起' })
    const { steps, origins } = reviseScore(source, edit(3, 6))
    expect(origins).toEqual([0, 1, 2, 3, 3, 3, 4])
    expect(
      steps.slice(3).map((s) => [s.bar, s.start, s.offset, s.length, s.tieIn, s.tieOut, s.slur]),
    ).toEqual([
      ['1', 3, 3, 1, false, true, '连奏起'],
      ['2', 4, 0, 4, true, true, '连奏'],
      ['3', 8, 0, 1, true, false, '连奏'],
      ['3', 9, 1, 1, false, false, ''],
    ])
    expect(steps[3]).toMatchObject(marks)
    for (const fragment of steps.slice(4, 6)) {
      expect(fragment).toMatchObject({ chord: [64], chordNames: ['E4'] })
      for (const key of Object.keys(marks)) expect(fragment).not.toHaveProperty(key)
    }
  })

  it('保留弱起、重复小节号、变拍、谱号及调号所在的时间', () => {
    const source = pulses(5)
    source[0].bar = '0'
    for (const i of [1, 2]) Object.assign(source[i], { bar: 'A', offset: i - 1, beats: 2 })
    for (const i of [3, 4])
      Object.assign(source[i], {
        bar: 'A',
        offset: i - 3,
        beats: 6,
        unit: 0.5,
        fifths: -2,
        clef: 'bass',
      })
    source[2].slur = '连奏止'
    const { steps } = reviseScore(source, edit(1, 1.5))
    expect(steps[0]).toEqual(source[0])
    expect(steps[1]).toMatchObject({ bar: 'A', beats: 2, length: 1.5, offset: 0 })
    expect(steps[2]).toMatchObject({ bar: 'A', start: 2.5, length: 0.5, tieOut: true, slur: '连奏' })
    expect(steps[3]).toMatchObject({
      bar: 'A',
      start: 3,
      length: 0.5,
      offset: 0,
      beats: 6,
      unit: 0.5,
      fifths: -2,
      clef: 'bass',
      tieIn: true,
      slur: '连奏止',
    })
    expect(steps[4]).toMatchObject({ start: 3.5, offset: 0.5 })
  })

  it('时值缩短后仍连续，跨小节的休止不生成延音或指法', () => {
    const source = pulses(5)
    source[3].fingering = 1
    const changes = edit(1, 0.75)
    changes.set(3, { midi: null, length: 2 })
    const { steps } = reviseScore(source, changes)
    expect(steps[2].start).toBe(1.75)
    expect(steps.slice(3, 5).map((s) => s.length)).toEqual([1.25, 0.75])
    for (const s of steps.slice(3, 5)) {
      expect(s).toMatchObject({ midi: null, name: '休止', tieIn: false, tieOut: false })
      expect(s.fingering).toBeUndefined()
    }
    expect(steps[5]).toMatchObject({ start: 4.75, offset: 0.75 })
  })

  it('音符跨入不同调号后，以修订位置的调号拼写新音高', () => {
    const source = pulses(5)
    source[4].fifths = -2
    const changes = edit(1, 2)
    changes.set(3, { midi: 61, length: 1 })
    const { steps } = reviseScore(source, changes)
    expect(steps[3]).toMatchObject({ bar: '2', offset: 0, fifths: -2, name: 'D♭4' })
  })

  it('原延音链同步改变音高，拆分后链条持续到原末音', () => {
    const source = pulses(5)
    source[3].tieOut = source[4].tieIn = true
    const changes = edit(3, 2, 61)
    expect(() => reviseScore(source, changes)).toThrow(/延音线/)
    changes.set(4, { midi: 61, length: 1 })
    expect(
      reviseScore(source, changes)
        .steps.slice(3)
        .map((s) => [s.midi, s.tieIn, s.tieOut]),
    ).toEqual([
      [61, false, true],
      [61, true, true],
      [61, true, false],
    ])
  })

  it('旧谱中无关的延音标记不影响打开或修改其他位置', () => {
    const source = pulses(8)
    Object.assign(source[1], { midi: 61, name: 'C♯4', tieIn: true })
    expect(reviseScore(source, new Map()).steps).toStrictEqual(source)
    expect(reviseScore(source, edit(6, 1, 61)).steps[6].name).toBe('C♯4')
    expect(reviseScore(source, edit(6, 2)).steps.slice(0, 6)).toStrictEqual(source.slice(0, 6))
  })

  it('连续小数拍落在小节边界时，不产生极短延音或非零首拍偏移', () => {
    const source = pulses(24)
    const changes = new Map<number, ScoreChange>()
    for (let i = 0; i < 20; i++) changes.set(i, { midi: 60, length: 0.2 })
    const { steps } = reviseScore(source, changes)
    expect(steps).toHaveLength(24)
    expect(steps[20]).toMatchObject({ bar: '2', start: 4, offset: 0, length: 1 })
    expect(steps.every((s) => s.length > 0.1 && !s.tieIn && !s.tieOut)).toBe(true)
  })

  it('三连音可改音高，允许完整移动，不允许单音变长或拆组', () => {
    const source = [
      ...pulses(3),
      ...makeSteps([
        [60, 1 / 3],
        [60, 1 / 3],
        [60, 1 / 3],
      ]).map((s) => ({
        ...s,
        tuplet: 3,
        start: s.start + 3,
        offset: s.offset + 3,
      })),
    ]
    expect(reviseScore(source, edit(3, 1 / 3, 61)).steps[3].tuplet).toBe(3)
    expect(reviseScore(source, edit(0, 2)).steps[3]).toMatchObject({ bar: '2', offset: 0, tuplet: 3 })
    expect(() => reviseScore(source, edit(3, 1 / 2))).toThrow(/三连音/)
    expect(() => reviseScore(source, edit(0, 1.5))).toThrow(/拆开三连音/)
  })

  it('保留练习设置及书签，区间覆盖完整延音，定位到首片并更新换气点和锁定', () => {
    const mark = {
      name: '校对',
      memo: '测',
      difficult: true,
      left: 2,
      right: 3,
      bpm: 53,
      loop: true,
      repeatCount: 3,
      restSeconds: 5,
    }
    const sheet: Sheet = {
      kind: 'sheet',
      id: 'probe',
      name: '测试',
      time: 1,
      star: true,
      tags: ['标注'],
      category: '练习',
      bpm: 70,
      steps: pulses(8),
      marks: [mark],
      breaths: [2, 5],
      locks: { 0: 'A', 6: 'B' },
    }
    const changes = edit(3, 2)
    changes.set(0, { midi: 61, length: 1 })
    const revision = reviseScore(sheet.steps, changes)
    const revised = remapSheet(sheet, revision)
    expect(revised).toEqual({
      ...sheet,
      steps: revision.steps,
      marks: [{ ...mark, right: 4 }],
      breaths: [2, 6],
      locks: { 7: 'B' },
    })
    const current = { ...mark, left: 3, right: 7, position: 6 }
    expect(remapRange(current, revision)).toEqual({ ...current, left: 3, right: 8, position: 7 })
    expect(remapRange({ ...current, position: 3 }, revision).position).toBe(3)
    expect(sheet.marks[0].right).toBe(3)
    expect(sheet.steps).toHaveLength(8)
  })

  it('拒绝无效修改以及拆分后超过存储上限的谱面', () => {
    const source = pulses(2)
    source[0].chord = [64]
    expect(() => reviseScore(source, edit(0, 1, 64))).toThrow(/重复/)
    expect(() => reviseScore(source, edit(0, 1, null))).toThrow(/和弦/)
    expect(() => reviseScore(source, edit(2, 1))).toThrow(/找不到/)
    expect(() => reviseScore(source, edit(0, 0))).toThrow(/时值/)
    expect(() => reviseScore(source, edit(0, 1, 128))).toThrow(/音高/)
    expect(() => reviseScore(pulses(5000), edit(3, 2))).toThrow(/5000/)
  })
})
