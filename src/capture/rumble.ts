import { analyze, roomLevel } from './process'

// Third-order high-pass by cascading a pole with a Q=1 biquad.
// Applied only to chromatic reed capture, never to singing or calibration of the system gain.
export function rumbleFilter(rate: number) {
  const cut = (2 * Math.PI * 135) / rate,
    k = 1 / (1 + cut),
    alpha = Math.sin(cut) / 2
  const b = (1 + Math.cos(cut)) / (2 * (1 + alpha)),
    a = (-2 * Math.cos(cut)) / (1 + alpha),
    c = (1 - alpha) / (1 + alpha)
  let x1 = 0,
    x2 = 0,
    prev = 0,
    y1 = 0,
    y2 = 0
  return (v: number) => {
    const x = k * (x1 + v - prev),
      y = b * (x - 2 * x1 + x2) - a * y1 - c * y2
    prev = v
    x2 = x1
    x1 = x
    y2 = y1
    y1 = y
    return Math.abs(v) >= 0.995 ? v : y
  }
}

export function removeRumble(data: Float32Array, rate: number) {
  return data.map(rumbleFilter(rate))
}

// Only offer a separate review candidate when suppressing low frequencies
// reduces the measured noise by at least 6 dB. Preserve saturation and run
// exactly the same pitch, clipping, stability and contrast tests again.
export function retryFiltered(data: Float32Array, rate: number, target: number) {
  const room = roomLevel(data, rate)
  if (!(room > 0)) return
  const filtered = removeRumble(data, rate)
  if (roomLevel(filtered, rate) > room / 2) return
  const result = analyze(filtered, rate, target)
  if (result.take) return { result, data: filtered, rate }
}
