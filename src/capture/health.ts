import { tr } from '../i18n'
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
        ? tr('health.stayQuietForOneSecondTo')
        : floor === undefined
          ? tr('health.tooFewFramesMeasureAgain')
          : peak >= 0.995
            ? tr('health.clippingDetectedLowerTheInputLevel')
            : level < -66
              ? tr('health.waitingForSoundCheckTheInput')
              : snr !== null && snr < 12
                ? tr('health.moveCloserToTheMicAway')
                : tr('health.goodSeparationFromBackgroundNoise')
    return { rate, floor, snr, level, best: this.peak, tip, bands: spectrum(data, rate), waveform }
  }
}
