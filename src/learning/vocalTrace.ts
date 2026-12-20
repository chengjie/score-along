// SVG coordinates for the last two seconds. Retain only timestamps and plot
// positions, never microphone data. The numeric readout stays unclipped.
const windowMs = 2000
const gapMs = 120
export function traceY(cents: number) {
  return 16 - (13 * Math.max(-100, Math.min(100, cents))) / 100
}

export class VocalTrace {
  private points: { at: number; y: number; move: boolean }[] = []
  private previousTarget: number | null = null

  push(now: number, cents: number | null, target: number | null) {
    while (this.points.length && now - this.points[0].at > windowMs) this.points.shift()
    const y = cents === null || target === null || !Number.isFinite(cents) ? null : traceY(cents)
    if (y !== null) {
      const previous = this.points.at(-1)
      const move = !previous || target !== this.previousTarget || now - previous.at > gapMs
      this.points.push({ at: now, y, move })
    }
    this.previousTarget = y === null ? null : target
    let path = ''
    for (const [i, point] of this.points.entries()) {
      const x = 157 - (154 * (now - point.at)) / windowMs
      path += (i === 0 || point.move ? 'M' : 'L') + x.toFixed(1) + ' ' + point.y.toFixed(1)
    }
    return { path, y }
  }
}
