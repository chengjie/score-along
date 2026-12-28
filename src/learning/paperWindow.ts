import type { LineBox } from './reading'

// The two spacers represent all unmounted systems. Keep their heights in
// CSS pixels, including fractional zoom, so a remount preserves scrollTop.
export function paperWindow(boxes: LineBox[], first: number, last: number) {
  const count = boxes.length
  const from = count <= 16 ? 0 : Math.max(0, first - 4)
  const to = count <= 16 ? count : Math.min(count, last + 5)
  return {
    from,
    to,
    above: boxes[from]?.top ?? 0,
    below: to < count ? boxes[count - 1].bottom - boxes[to].top : 0,
  }
}

export function estimatedLines(count: number, height: number): LineBox[] {
  return Array.from({ length: count }, (_, i) => ({ top: i * height, bottom: (i + 1) * height }))
}

// Read only the mounted rows. Reflow the cached suffix once per batch and
// only when the measured heights actually change. No DOM reads in this pass.
export function measureLines(boxes: LineBox[], from: number, heights: number[]) {
  let shift = 0
  const end = Math.min(boxes.length, from + heights.length)
  for (let i = from; i < end; i++) {
    const box = boxes[i]
    const height = heights[i - from]
    const previous = box.bottom - box.top
    box.top += shift
    if (height > 0 && Number.isFinite(height)) shift += height - previous
    box.bottom += shift
  }
  if (!shift) return
  for (let i = end; i < boxes.length; i++) {
    boxes[i].top += shift
    boxes[i].bottom += shift
  }
}
