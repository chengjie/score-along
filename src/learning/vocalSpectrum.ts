import FFT from 'fft.js'

type Estimate = { pitch: number; confidence: number }
const size = 1024
const step = 16000 / size
const window = Float32Array.from(
  { length: size },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size),
)

// Independent 64 ms measurement of the separated 16 kHz voice, centred
// on the same 10 ms clock as the note boundaries. No prior pitch is needed.
export function vocalSpectrum(lead: Float32Array, a4: number): (tick: number) => Estimate | undefined {
  const fft = new FFT(size)
  const frame = new Float32Array(size)
  const bins = fft.createComplexArray()
  const power = new Float64Array(size / 2 + 1)
  const hz = new Float64Array(size / 2),
    gain = new Float64Array(size / 2)
  const cache = new Map<number, Estimate | undefined>()

  function measure(center: number): Estimate | undefined {
    // Do not borrow a voiced neighbour to bridge a silent centre.
    let energy = 0
    for (let i = center - 80; i < center + 80; i++) energy += lead[i] ** 2
    if (!(energy > 160 * 0.0006 ** 2)) return
    for (let i = 0; i < size; i++) frame[i] = window[i] * lead[center - size / 2 + i]
    fft.realTransform(bins, frame)
    let total = 0,
      peak = 0
    for (let i = 0; i < power.length; i++) {
      const p = bins[2 * i] ** 2 + bins[2 * i + 1] ** 2
      power[i] = p
      total += p
      peak = Math.max(peak, p)
    }
    if (!(peak > 0.07 * total) || !Number.isFinite(total)) return

    // Interpolate log power at each local maximum. The fitted height
    // corrects for energy lost when a partial lies between FFT bins.
    let count = 0
    for (let i = 4; i * step <= 4800; i++) {
      const p = power[i]
      if (p < 0.004 * peak || p <= power[i - 1] || p < power[i + 1]) continue
      const l = Math.log(Math.max(1e-12, power[i - 1] / p))
      const r = Math.log(Math.max(1e-12, power[i + 1] / p))
      const offset = (0.5 * (l - r)) / (l + r)
      hz[count] = (i + offset) * step
      // Two close voices can form one wide peak midway between them.
      // Compare its log curvature with a Hann lobe (about 2.77 at the
      // bin centre, 3.22 halfway). Allow more broadening at higher
      // frequencies, where the same vibrato sweeps across more bins.
      if (-l - r < 2.52 + 1.6 * offset ** 2 - (hz[count] / 600) ** 2) continue
      gain[count++] = Math.sqrt(p * Math.exp(0.25 * (r - l) * offset))
    }

    let best = 0,
      runner = 0,
      fundamental = 0,
      spread = 0
    for (let root = 0; root < count && hz[root] <= 1100; root++) {
      const base = hz[root]
      if (base < 72 || gain[root] ** 2 < 0.008 * peak) continue
      let weight = gain[root],
        sum = 0,
        square = 0,
        score = weight ** 2
      let parts = 1,
        odd = false,
        j = root + 1
      for (let k = 2; k <= 12 && j < count; k++) {
        const target = k * base
        const tolerance = 3 + target * 0.009
        while (j < count && hz[j] < target - tolerance) j++
        let top = -1
        while (j < count && hz[j] <= target + tolerance) {
          if (top < 0 || gain[j] > gain[top]) top = j
          j++
        }
        if (top < 0) continue
        if (k % 2) odd = true
        parts++
        const delta = hz[top] / k - base
        weight += gain[top]
        sum += gain[top] * delta
        square += gain[top] * delta ** 2
        score += gain[top] ** 2
      }
      if (parts < 3 || !odd) continue
      if (score > best) {
        runner = best
        best = score
        fundamental = base + sum / weight
        spread = Math.sqrt(Math.max(0, square / weight - (sum / weight) ** 2))
      } else runner = Math.max(runner, score)
    }

    // A Hann-windowed sinusoid occupies 1.5 bins of equivalent bandwidth.
    // Reject diffuse energy, competing families and poorly tuned partials.
    const coverage = Math.min(1, (1.5 * best) / total)
    if (coverage < 0.65 || runner > 0.42 * best) return
    const disagreement = spread / (0.3 + 0.012 * fundamental)
    if (disagreement > 1) return
    const confidence = coverage * (1 - (0.35 * runner) / best) * (1 - 0.35 * disagreement)
    if (confidence < 0.6) return
    const pitch = 69 + 12 * Math.log2(fundamental / a4)
    if (pitch >= 0 && pitch <= 127) return { pitch, confidence }
  }

  return (tick) => {
    const center = tick * 160
    if (
      !Number.isInteger(tick) ||
      center < size / 2 ||
      center + size / 2 > lead.length ||
      !Number.isFinite(a4) ||
      a4 <= 0
    )
      return
    if (!cache.has(tick)) cache.set(tick, measure(center))
    return cache.get(tick)
  }
}
