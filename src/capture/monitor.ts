import { tr } from '../i18n'
import FFT from 'fft.js'
import { rumbleFilter } from './rumble'
import { PitchDetector } from 'pitchy'
import { pitchError } from '../music'
import { analysisSignal, db, length, quiet, rms, roomLevel, minimumFrames } from './process'

export const maxLength = 6
export type Meter = {
  bands: number[]
  hz: number | null
  noise: number | null
  snr: number | null
  onset: number | null
  limit: number
  peak: number
  voiced: boolean
  held: number
  released: boolean
  rate: number
}
const amplitude = (gain: number) => 10 ** (gain / 20)
export function applyGain(data: Float32Array, gain: number) {
  const ratio = amplitude(gain)
  // Never hide a saturated physical input by attenuating it in software.
  return gain === 0 ? data : data.map((x) => (Math.abs(x) >= 0.995 ? x : x * ratio))
}
export function calibrate(data: Float32Array, rate: number) {
  const room = roomLevel(data, rate)
  const levels: number[] = []
  const width = Math.round(0.04 * rate)
  let peak = 0
  for (let i = Math.round(quiet * rate); i + width <= data.length; i += width) {
    const chunk = data.subarray(i, i + width)
    for (const v of chunk) peak = Math.max(peak, Math.abs(v))
    levels.push(rms(chunk))
  }
  levels.sort((a, b) => b - a)
  const level = levels[Math.floor(levels.length * 0.25)] ?? 0
  const contrast = db(level / Math.max(0.00001, room))
  const error =
    peak >= 0.995
      ? tr('monitor.inputClippingLowerDeviceVolumeAnd')
      : level < 0.0008
        ? tr('monitor.noSustainedSoundDetectedTryAgain')
        : contrast < 12
          ? tr('monitor.instrumentTooCloseToTheNoise')
          : ''
  return {
    noise: db(room),
    peak: db(peak),
    contrast,
    error,
    gain: error ? 0 : Math.max(-12, Math.min(18, -19 - db(level), -4 - db(peak))),
  }
}

const fftSize = 2048
const fft = new FFT(fftSize)
const hann = Float32Array.from(
  { length: fftSize },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / fftSize),
)
export function spectrum(data: Float32Array, rate: number) {
  const bins = fft.createComplexArray()
  const offset = data.length - fftSize
  fft.realTransform(
    bins,
    hann.map((w, i) => w * (data[offset + i] ?? 0)),
  )
  const result = new Array<number>(40).fill(-90)
  for (let k = 1; k <= fftSize / 2; k++) {
    const hz = (k * rate) / fftSize
    if (hz > 8000) break
    const index = Math.min(39, Math.floor(hz / 200))
    result[index] = Math.max(
      result[index],
      db((4 * Math.hypot(bins[2 * k], bins[2 * k + 1])) / fftSize),
    )
  }
  return result
}
// Feed the same collector from the browser and the native input. Only contiguous
// prefixes enter the detector. Restarting clears the noise estimate and timer.
export class Monitor {
  private pitch = PitchDetector.forFloat32Array(4096)
  private noise: number | null = null
  private onset: number | null = null
  private sustained = 0
  private usable = false
  private silence = 0
  private last = 0
  private filter?: ReturnType<typeof rumbleFilter>
  constructor(
    readonly target: number,
    readonly gain: number,
    readonly calibration: boolean,
    readonly show: (m: Meter) => void,
    readonly suppressRumble = false,
  ) {}
  reset() {
    this.filter = undefined
    this.usable = false
    this.noise = this.onset = null
    this.sustained = this.silence = this.last = 0
  }
  // Process only newly received samples, before metering. Both the meter and
  // the final detector now consume the same signal and share one filter state.
  condition(block: Float32Array, rate: number) {
    if (!this.suppressRumble) return
    const filter = (this.filter ??= rumbleFilter(rate))
    for (let i = 0; i < block.length; i++) block[i] = filter(block[i])
  }
  inspect(data: Float32Array, rate: number) {
    const seconds = data.length / rate
    const ratio = amplitude(this.gain)
    if (seconds >= quiet && this.noise === null) this.noise = roomLevel(data, rate) * ratio
    const recent = data.subarray(-4096)
    const raw = recent.subarray(-2048)
    let peak = 0
    for (const v of raw) peak = Math.max(peak, Math.abs(v))
    const loud = rms(raw) * ratio >= Math.max(0.003, (this.noise ?? 0) * 2)
    const [f, c] =
      loud && recent.length === 4096 ? this.pitch.findPitch(analysisSignal(recent, rate), rate) : [0, 0]
    const hz = c >= 0.89 && f >= 90 && f <= 4000 ? f : null
    const voiced = hz !== null && Math.abs(pitchError(hz, this.target)) <= 48
    const dt = seconds - this.last
    this.last = seconds
    if (seconds >= quiet) {
      this.sustained = voiced ? this.sustained + dt : 0
      if (this.sustained >= 0.14 && this.onset === null)
        this.onset = Math.max(quiet, seconds - this.sustained)
      if (this.sustained >= 1.35) this.usable = true
      this.silence = loud ? 0 : this.silence + dt
      // Ignore a short false start without consuming the time for the real note.
      if (!this.usable && this.silence >= 0.25) this.onset = null
    }
    const limit = this.calibration
      ? 3
      : this.onset === null
        ? maxLength
        : Math.min(maxLength, Math.max(length, this.onset + 2.6))
    this.show({
      bands: spectrum(raw, rate).map((v) => v + this.gain),
      hz,
      noise: this.noise === null ? null : db(this.noise),
      snr: this.noise === null ? null : db((rms(raw) * ratio) / Math.max(1e-5, this.noise)),
      onset: this.onset,
      limit,
      peak: peak >= 0.995 ? 0 : db(peak * ratio),
      voiced,
      held: this.sustained,
      released: this.usable && !loud,
      rate,
    })
    return (
      seconds >= limit ||
      (!this.calibration &&
        this.onset !== null &&
        data.length >= minimumFrames(rate) &&
        this.usable &&
        this.silence >= 0.32)
    )
  }
}
