import { describe, expect, it } from 'vitest'
import {
  completeTies,
  compositionPitch,
  compositionRows,
  harmonyLane,
  harmonyPosition,
  selectionStrip,
} from '../src/learning/compositionPaper'
import { layout } from '../src/learning/editor'
import { staffChunks } from '../src/learning/staffNotation'

const both = [true, true]

describe('作曲谱纸', () => {
  it('和弦标记位于独立谱层，加号按音符列宽收窄，长和弦名按谱面实测宽度缩放', () => {
    const narrow = { x: 52, top: 22 + harmonyLane, size: 28 }
    expect(harmonyPosition(narrow)).toEqual({
      left: '52px',
      top: '22px',
      minWidth: '28px',
      transform: 'translateX(-50%) scaleX(0.5)',
    })
    expect(harmonyPosition({ ...narrow, markScale: 0.38 }).transform).toBe(
      'translateX(-50%) scaleX(0.38)',
    )
    expect(harmonyPosition({ x: 85, top: 48, size: 80 }).transform).toBe('translateX(-50%) scaleX(1)')
  })

  it('双击小节或逆向拖选经过跨行长音时涵盖整个延音链，不吞掉后续同音', () => {
    const steps = layout(
      [
        { midi: null, length: 3 },
        { midi: 60, length: 14 },
        { midi: 60, length: 1 },
      ],
      4,
      0,
    )
    expect(completeTies(steps, { left: 2, right: 4 })).toEqual({ left: 1, right: 5 })
    expect(completeTies(steps, { left: 5, right: 6 })).toEqual({ left: 1, right: 6 })
    expect(completeTies(steps, { left: 6, right: 6 })).toEqual({ left: 6, right: 6 })
    expect(completeTies(steps, { left: 5, right: 7 })).toBeUndefined()
  })

  it('按实际列宽绘制连续选区，仅首尾两行标出端点，虚拟行和选段之外无底色', () => {
    const columns = [50, 80, 153].map((x) => ({ x, top: 22, pad: 79, numbers: 41 }))
    const span = { left: 2, right: 7 }
    const strip = (start: number) => selectionStrip(columns, start, 200, span)
    expect(strip(0)).toEqual({
      class: { first: true, last: false },
      style: { left: '133px', top: '22px', width: '66px', height: '120px' },
    })
    expect(strip(3)).toMatchObject({ class: { first: false, last: false }, style: { width: '198px' } })
    expect(strip(6)).toMatchObject({
      class: { first: false, last: true },
      style: { left: '1px', width: '99px' },
    })
    expect(strip(9)).toBeUndefined()
    expect(selectionStrip([], 0, 200, span)).toBeUndefined()
    expect(selectionStrip(columns, 0, 200, { left: 0, right: 0 })?.style.width).toBe('35px')
  })

  it('首屏为空谱铺四小节一行，空拍不进入原谱', () => {
    const original = layout([], 4, 0)
    const { rows, insertion, score } = compositionRows(original, 4, 0, 920, both, 2)
    expect(original).toEqual([])
    expect(insertion).toBe(0)
    expect(rows.map((r) => staffChunks(r.steps, true).length)).toEqual([4, 4])
    expect(score.at(-1)).toMatchObject({ bar: '8', start: 31, offset: 3 })
  })

  it('半拍后可紧接写入或跳到下一拍，缩放换行保留插入位置', () => {
    const original = layout([{ midi: 60, length: 1.5 }], 3, 0, -1)
    for (const [width, lines] of [
      [920, both],
      [460, [false, true]],
      [460, [true, false]],
    ] as const) {
      const { rows, score, insertion, end } = compositionRows(original, 3, -1, width, lines, 1, 7.5)
      expect(score[1]).toMatchObject({ start: 1.5, offset: 1.5, length: 0.5, beats: 3, fifths: -1 })
      expect(score.slice(0, 3).reduce((total, step) => total + step.length, 0)).toBe(3)
      expect(score[2].start - end).toBe(0.5)
      expect(score[insertion]).toMatchObject({ bar: '4', offset: 0, start: 9 })
      expect(rows.at(-1)!.end).toBeGreaterThanOrEqual(insertion)
      expect(original).toHaveLength(1)
    }
  })

  it('末小节写满仍显示下一拍，跨线的音在原位保留延音线', () => {
    const original = layout(
      [
        { midi: 60, length: 3 },
        { midi: 62, length: 13 },
      ],
      4,
      0,
    )
    const { rows, score, insertion } = compositionRows(original, 4, 0, 880, both, 1)
    expect(rows.length).toBeGreaterThan(1)
    expect(score.slice(0, insertion)).toEqual(original)
    expect(score[insertion - 1].tieIn).toBe(true)
    expect(score[insertion]).toMatchObject({ bar: '5', start: 16, offset: 0, tieIn: false })
  })

  it('按实际谱线、加线与调号计算点击音高，简谱区不写入', () => {
    const grid = { bottom: 60, spacing: 10 }
    expect(compositionPitch(70, grid, 0)?.midi).toBe(60)
    expect(compositionPitch(75, grid, 0)?.ledger).toEqual([-5])
    expect(compositionPitch(0, grid, 0)?.ledger).toEqual([10, 0])
    expect(compositionPitch(60, grid, 0)?.midi).toBe(64)
    expect(compositionPitch(54, grid, 1)).toMatchObject({ midi: 66, name: 'F♯4', y: 55 })
    expect(compositionPitch(40, grid, -1)?.midi).toBe(70)
    expect(compositionPitch(60, grid, 0, 'bass')?.midi).toBe(43)
    expect(compositionPitch(92, grid, 0)).toBeUndefined()
    expect(compositionPitch(15, { bottom: 0, spacing: 0 }, 0)).toBeUndefined()
  })
})
