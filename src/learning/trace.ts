import type { Signal } from '../detector'
export type PitchReport = {
  onsetMs: number
  pauseMs: number
  spread: number
  segments: (number | null)[]
}
export type Point = { ms: number; cents: number | null }
export const minimumInput = 0.4
export class Trace {
  points: Point[] = []
  private pause = 0
  private quiet = 0
  private waitingForVoice = 0
  private onset: number | null = null
  private bins = Array.from({ length: 3 }, () => ({ ms: 0, total: 0, square: 0 }))
  gap(ms: number) {
    this.points.push({ ms, cents: null })
    this.quiet = 0
    this.waitingForVoice = 0
  }
  add(start: number, end: number, a: number | null, b: number | null, signal: Signal) {
    this.points.push({ ms: end, cents: b })
    if (signal === 'quiet' && this.onset !== null) this.quiet += end - start
    if (signal !== 'quiet') {
      if (this.quiet >= 100) this.waitingForVoice += this.quiet
      this.quiet = 0
    }
    if (b !== null) {
      this.pause += this.waitingForVoice
      this.waitingForVoice = 0
    }
    if (a === null || b === null) return
    this.onset ??= start
    const cents = (a + b) / 2
    this.bins.forEach((bin, i) => {
      const dt = Math.max(0, Math.min(end, (i + 1) * 1000) - Math.max(start, i * 1000))
      bin.ms += dt
      bin.total += dt * cents
      bin.square += dt * cents * cents
    })
  }
  report(): PitchReport {
    const sum = this.bins.reduce((s, b) => ({
      ms: s.ms + b.ms,
      total: s.total + b.total,
      square: s.square + b.square,
    }))
    const variance = sum.ms ? sum.square / sum.ms - (sum.total / sum.ms) ** 2 : 0
    return {
      onsetMs: Math.round(this.onset ?? 3000),
      pauseMs: Math.round(this.pause),
      spread: Math.round(Math.sqrt(Math.max(0, variance))),
      segments: this.bins.map((b) => (b.ms >= 120 ? Math.round(b.total / b.ms) : null)),
    }
  }
}
export function feedback(r: PitchReport, tolerance: number) {
  const [start, mid, end] = r.segments
  const tips = []
  if (r.onsetMs > 300) tips.push('起音较晚')
  if (start == null) tips.push('起音信号不足')
  if (mid == null) tips.push('中段信号不足')
  if (start != null && Math.abs(start) > tolerance) tips.push(start > 0 ? '起音偏高' : '起音偏低')
  if (mid != null && Math.abs(mid) > tolerance) tips.push(mid > 0 ? '中段偏高' : '中段偏低')
  if (end != null && mid != null && end < mid - tolerance && end < -tolerance) tips.push('尾音下滑')
  else if (end != null && Math.abs(end) > tolerance) tips.push(end > 0 ? '尾音偏高' : '尾音偏低')
  if (end == null) tips.push('尾音信号不足')
  if (r.pauseMs) tips.push('中途停顿 ' + r.pauseMs + ' ms')
  if (r.spread > tolerance) tips.push('音高波动较大')
  return tips.join(' · ') || '各段平均音高在容差内'
}

export function practiceTip(r: PitchReport, tolerance: number, passed: boolean) {
  if (r.onsetMs > 300) return '再练一次，准备时先听清目标音，提示出现就发声。'
  if (r.pauseMs >= 100 || r.segments.some((v) => v === null))
    return '试着保持一个清晰的单音，等进度走满再停。'
  const [first, mid, end] = r.segments as number[]
  if (Math.abs(end) > tolerance && Math.abs(mid) <= tolerance)
    return '留意最后一秒，让尾音和中段一样稳。'
  if (r.spread > tolerance) return '先用舒服的力度发声，观察曲线能否稳定在目标线附近。'
  const offset = [first, mid, end].find((v) => Math.abs(v) > tolerance)
  if (offset !== undefined)
    return '再听目标音，试着把音高稍微' + (offset > 0 ? '降低' : '升高') + '，让曲线靠近中线。'
  return passed ? '可以再练一次，看看三段能否都保持稳定。' : '再听目标音，尽量让曲线持续留在容差带内。'
}
