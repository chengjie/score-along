// A 60 ms UVR window at 16 kHz. Low-pass before decimation, then compare
// 45 ms pairs centred on the requested instant for each candidate period.
const rate = 16000
const half = 480
const width = 720
const lastLag = Math.ceil(rate / 70) + 1
const size = width + lastLag

// Independent periodicity evidence for a separated voice. Clarity measures
// waveform repetition only. Even a very clear tone can be an instrument.
export function vocalYin(lead: Float32Array, time: number, a4: number) {
  const start = Math.round(time * rate) - half
  if (!(start >= 0 && start + 2 * half <= lead.length && a4 > 0 && Number.isFinite(a4))) return
  const x = new Float32Array(size)
  let sum = 0,
    energy = 0,
    middle = 0
  for (let i = 0; i < size; i++) {
    const k = start + half - size / 2 + i
    const y = (lead[k - 2] + 4 * lead[k - 1] + 6 * lead[k] + 4 * lead[k + 1] + lead[k + 2]) / 16
    x[i] = y
    sum += y
    energy += y * y
    // The two sides of a missing 10 ms frame may agree despite the gap.
    if (Math.abs(i - size / 2) < 64) middle += y * y
  }
  if (!(energy - sum ** 2 / size > size * 1e-7 && middle > 0.01 * energy)) return

  // YIN cumulative mean normalized difference. Interpolate raw differences
  // around each minimum to avoid rounding high pitches to short integer lags.
  let total = 0,
    left = 0,
    center = 0,
    period = 0,
    error = 0.25
  for (let lag = 1; lag <= lastLag; lag++) {
    const begin = (lastLag - lag) >> 1
    let right = 0
    // Skip alternate sample pairs, but retain the original lag resolution.
    for (let i = begin; i < begin + width; i += 2) {
      const delta = x[i] - x[i + lag]
      right += delta * delta
    }
    if (left > center && right >= center && total > 0) {
      const offset = (left - right) / (2 * (left + right - 2 * center))
      const candidate = lag - 1 + offset
      const residual = Math.max(0, center + (offset * (right - left)) / 4)
      const normalized = (residual * (lag - 1)) / total
      // Prefer the first good trough. A strong second harmonic can leave a
      // shallow half-period trough, so allow a much cleaner full period.
      if (period ? normalized < (error - 0.04) * 0.4 : normalized < error) {
        period = candidate
        error = normalized
        if (error <= 0.04) break
      }
    }
    if (period && lag > 3.1 * period + 1) break
    total += right
    left = center
    center = right
  }
  const hz = rate / period
  if (!(hz >= 69 && hz <= 1120)) return
  const midi = 69 + 12 * Math.log2(hz / a4)
  if (midi >= 0 && midi <= 127) return { midi, clarity: 1 - error }
}
