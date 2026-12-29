import { tr } from '../i18n'
import { positions, type Tuning } from './instruments'
export function hands(mode: string, reverse: boolean) {
  const offsets = [0, 2, 4, 5, 7, 9, 11, 12],
    left = [5, 4, 3, 2, 1, 3, 2, 1],
    right = [1, 2, 3, 1, 2, 3, 4, 5]
  if (mode === '反向双手')
    return offsets
      .map((n, i) => ({ notes: [48 + offsets[7 - i], 60 + n], left: left[7 - i], right: right[i] }))
      .map((p, i, all) => (reverse ? all[7 - i] : p))
  const plan = offsets.map((n, i) => ({
    notes: mode === '左手' ? [48 + n] : mode === '右手' ? [60 + n] : [48 + n, 60 + n],
    left: left[i],
    right: right[i],
  }))
  return reverse ? plan.reverse() : plan
}
export function velocityReport(values: number[], pedals: number) {
  if (!values.length) return tr('hands.onScreenPracticeNoVelocityData')
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  return tr('hands.velocitySummary', {
    mean: Math.round(mean),
    min: Math.min(...values),
    max: Math.max(...values),
    count: pedals,
  })
}
export function tabScale(tuning: Tuning, root: number, minor: boolean) {
  let prev = 0
  return (minor ? [0, 2, 3, 5, 7, 8, 10, 12] : [0, 2, 4, 5, 7, 9, 11, 12]).map((d) => {
    const list = positions(tuning).filter((p) => p.midi === d + root)
    const cost = (f: number) => Math.abs(f - prev) + Math.max(0, f - 5)
    const best = list.sort((a, b) => cost(a.fret) - cost(b.fret))[0]
    if (best) prev = best.fret
    return best
  })
}
export const shapes = [
  ['C', '× 3 2 0 1 0', '无名指落在五弦三品，避开六弦。'],
  ['G', '3 2 0 0 0 3', '中间三根空弦要保持清晰。'],
  ['Am', '× 0 2 2 1 0', '保持二弦食指，分别检查三、四弦。'],
  ['F', '1 3 3 2 1 1', '食指横按一品。先检查一、二弦，再逐根加入。'],
  ['Bm', '× 2 4 4 3 2', '食指从五弦横按二品，留意一弦。'],
  ['D', '× × 0 2 3 2', '从四弦开始，检查二弦三品。'],
]
