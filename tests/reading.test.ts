import { describe, expect, it } from 'vitest'
import { pageOffset, readDisplay, readingOffset, zoomLevels } from '../src/learning/reading'

function rows(...heights: number[]) {
  let bottom = 0
  return heights.map((height) => {
    const top = bottom
    bottom += height
    return { top, bottom }
  })
}

describe('看谱偏好', () => {
  it('恢复每档缩放和单一谱种', () => {
    for (const zoom of zoomLevels) {
      const display = { zoom, lines: [false, true] }
      expect(readDisplay(JSON.stringify(display))).toEqual(display)
    }
  })

  it('损坏或缺失时显示全部谱种，缩放与谱种分别校验', () => {
    const defaults = { zoom: 100, lines: [true, true] }
    for (const raw of [null, '{', 'null', '[]']) expect(readDisplay(raw)).toEqual(defaults)
    for (const lines of [[false, false, false], [true], [true, 0, false], '全部']) {
      expect(readDisplay(JSON.stringify({ zoom: 150, lines }))).toEqual({ ...defaults, zoom: 150 })
    }
    for (const zoom of [0, 123, '150', null]) {
      const lines = [true, false]
      expect(readDisplay(JSON.stringify({ zoom, lines }))).toEqual({ zoom: 100, lines })
    }
  })
})

const score = rows(100, 100, 100, 100, 100, 100, 100)

describe('自动跟谱', () => {
  it('当前行和下一行已完整可见时保持静止，否则提前换行，宽裕时保留上一行', () => {
    expect(readingOffset(score, 1, 0, 300)).toBe(0)
    expect(readingOffset(score, 2, 0, 300)).toBe(100)
    expect(readingOffset(score, 2, 0, 200)).toBe(200)
    expect(readingOffset(score, 2, 250, 200)).toBe(200)
  })

  it('放不下下一行时优先保留当前行，跳到结尾时停在实际页底', () => {
    const mixed = rows(100, 80, 330, 75)
    expect(readingOffset(mixed, 1, 0, 220)).toBe(0)
    expect(readingOffset(mixed, 2, 0, 220)).toBe(180)
    expect(readingOffset(mixed, 3, 0, 220)).toBe(365)
    expect(readingOffset(mixed, 3, 365, 220)).toBe(365)
    expect(readingOffset(mixed, 3, 365, 400)).toBe(185)
  })

  it('重排期间尚未测量出当前行或可用高度时不跳动', () => {
    expect(readingOffset([], -1, 80, 200)).toBe(80)
    expect(readingOffset(score, 2, 80, 0)).toBe(80)
  })
})

describe('手动翻谱', () => {
  it('向下保留最后一整行，向上保留第一整行，按实际行高计算', () => {
    const mixed = rows(95, 75, 120, 60, 140, 90)
    expect(pageOffset(mixed, 0, 300, 1)).toBe(170)
    expect(pageOffset(mixed, 170, 300, -1)).toBe(0)
    expect(pageOffset(mixed, 210, 300, -1)).toBe(170)
  })

  it('最后一页不足一屏时按剩余距离滚动，首尾不会越界', () => {
    expect(pageOffset(score, 0, 300, -1)).toBe(0)
    expect(pageOffset(score, 300, 300, 1)).toBe(400)
    expect(pageOffset(score, 400, 300, 1)).toBe(400)
    expect(pageOffset(score, 400, 300, -1)).toBe(200)
    expect(pageOffset(score, 0, 650, 1)).toBe(50)
    expect(pageOffset(score, 50, 650, -1)).toBe(0)
    expect(pageOffset(score, 0, 900, 1)).toBe(0)
    expect(pageOffset([], 0, 240, 1)).toBe(0)
    expect(pageOffset(score, 150, 0, 1)).toBe(150)
  })

  it('大倍率下逐屏看完超高行，正向和反向都不漏谱', () => {
    for (const layout of [rows(770), rows(120, 770, 140), rows(770, 140, 660)]) {
      const height = 250
      const end = layout[layout.length - 1].bottom - height
      const maxTurns = layout.length + Math.ceil(end / height)
      for (const direction of [1, -1] as const) {
        let offset = direction > 0 ? 0 : end
        const target = direction > 0 ? end : 0
        for (let count = 0; offset !== target && count < maxTurns; count++) {
          const next = pageOffset(layout, offset, height, direction)
          expect((next - offset) * direction).toBeGreaterThan(0)
          expect(Math.abs(next - offset)).toBeLessThanOrEqual(height)
          offset = next
        }
        expect(offset).toBe(target)
      }
    }
  })
})
