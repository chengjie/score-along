import { tr } from '../i18n'
import type { Draft } from './editor'
export type Head = Draft & { x: number; y: number; staff: number }
// Horizontal printed staff extractor. Use the 5-line projection to define the
// local scale, then look for elliptical filled heads between narrow stems.
export function detectStaff(pixels: Uint8ClampedArray, w: number, h: number, bass = false) {
  if (w * h > 8_000_000 || w < 60 || pixels.length !== w * h * 4)
    throw Error(tr('scan.unsupportedImageDimensions'))
  const black = new Uint8Array(w * h),
    lines: number[] = []
  for (let y = 0; y < h; y++) {
    let dark = 0
    for (let x = 0; x < w; x++) {
      const p = y * w + x,
        i = p * 4
      if (pixels[i + 3] > 80 && pixels[i] + pixels[i + 1] + pixels[i + 2] < 480) {
        black[p] = 1
        dark++
      }
    }
    if (dark > w * 0.38) {
      if (lines.length && y - lines.at(-1)! <= 2) lines[lines.length - 1] = y
      else lines.push(y)
    }
  }
  const heads: Head[] = []
  let staff = 0
  for (let l = 0; l + 4 < lines.length; l++) {
    const d = (lines[l + 4] - lines[l]) / 4
    if (
      d < 5 ||
      d > 60 ||
      lines.slice(l, l + 5).some((y, i) => Math.abs(y - lines[l] - i * d) > d * 0.18)
    )
      continue
    const bottom = lines[l + 4]
    l += 4
    staff++
    const candidates: (Head & { score: number })[] = []
    const ink = (x: number, y: number) => black[Math.round(y) * w + Math.round(x)] || 0
    for (let n = -4; n <= 12; n++) {
      const y = bottom - (n * d) / 2
      if (y < d || y > h - d) continue
      for (let x = Math.floor(2 * d); x < w - d; x++) {
        let hit = 0,
          gap = 0
        for (const dy of [-0.27, -0.16, 0.16, 0.27]) {
          for (const dx of [-0.31, -0.16, 0, 0.16, 0.31])
            hit += ink(x + (dx - dy * 0.35) * d, y + dy * d)
          for (const dx of [-0.89, 0.89]) gap += ink(x + dx * d, y + dy * d)
        }
        if (hit < 15 || gap > 4) continue
        let stem = 0,
          flag = 0
        for (const side of [-1, 1]) {
          let count = 0
          for (let j = 4; j < 13; j++)
            if ([0.42, 0.51, 0.59, 0.67].some((k) => ink(x + side * k * d, y - (side * j * d) / 5)))
              count++
          if (count >= 6) {
            stem = count
            for (const k of [2.6, 2.8, 3, 3.2, 3.4])
              if (
                ink(x + side * 1.02 * d, y - side * k * d) &&
                ink(x + side * 1.32 * d, y - side * k * d)
              )
                flag++
          }
        }
        if (!stem) continue
        const step = (bass ? 18 : 30) + n
        const midi = 12 * (Math.floor(step / 7) + 1) + [0, 2, 4, 5, 7, 9, 11][step % 7]
        candidates.push({
          x,
          y,
          midi,
          clef: bass ? 'bass' : 'treble',
          length: flag >= 2 ? 0.5 : 1,
          score: hit - gap + stem * 0.25,
          staff,
        })
      }
    }
    const keep: Head[] = []
    for (const c of candidates.sort((a, b) => b.score - a.score)) {
      if (keep.length > 500) break
      if (!keep.some((p) => Math.abs(p.x - c.x) < d * 0.91)) keep.push(c)
    }
    heads.push(...keep.sort((a, b) => a.x - b.x))
  }
  return heads.slice(0, 1500)
}
