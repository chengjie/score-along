import { spectrum } from './monitor'
import { rms, db } from './process'
export { removeRumble } from './rumble'
export class InputProbe {
  private base: number[] = []
  private start = -1
  private last = -Infinity
  private peak = -100
  reset() {
    this.base = []
    this.start = -1
    this.last = -Infinity
    this.peak = -100
  }
  sample(data: Float32Array, rate: number, now: number) {
    if (now - this.last < 75) return
    if (this.start === -1) this.start = now
    this.last = now
    const level = db(rms(data)),
      elapsed = now - this.start
    if (elapsed >= 140 && elapsed <= 1000) this.base.push(level)
    const floor = this.base.slice().sort((a, b) => a - b)[Math.floor(this.base.length / 3)]
    const snr = elapsed >= 1000 && floor !== undefined ? level - floor : null
    const waveform = Array.from({ length: 160 }, (_, i) => data[Math.floor((i * data.length) / 320)])
    const peak = data.reduce((p, x) => Math.max(p, Math.abs(x)), 0)
    if (snr !== null) this.peak = Math.max(this.peak, snr)
    const tip =
      elapsed < 1000
        ? '安静一秒，正在估计背景'
        : floor === undefined
          ? '帧数不足，请重新测量'
          : peak >= 0.995
            ? '检测到削波，请降低输入电平'
            : level < -66
              ? '等待发声，请确认输入源'
              : snr !== null && snr < 12
                ? '请靠近麦克风，避开气流与外放'
                : '音量分离良好'
    return { rate, floor, snr, level, best: this.peak, tip, bands: spectrum(data, rate), waveform }
  }
}
