// Time and frequency evidence used only for preview. The FFT work buffers
// are owned by the player for one stream and are never retained by a song.
interface Spectrum {
  hz: number
  size: number
  stem: 'backing' | 'voice'
  mid: ArrayLike<number>
  cached: ArrayLike<number>
  vocalPower: Float64Array
  music: Float64Array
  stereo: Float64Array
}
const saturate = (x: number) => Math.max(0, Math.min(1, x))
const energy = (x: number, y: number) => x * x + y * y

export function harmonicGuide({ hz, size, stem, mid, cached, vocalPower, music, stereo }: Spectrum) {
  const bins = vocalPower.length
  // Recent spectra let the backing mask follow the decay of a sung note
  // without using an unbounded filter state. Rebuild this context on seek.
  const lookback = stem === 'backing' ? 16 : 0
  const bandEnd = Math.min(bins - 2, Math.floor(6200 / hz))
  const leadHistory = Array.from({ length: lookback }, () => new Float32Array(bandEnd + 1))
  const phasors = Array.from({ length: lookback ? 4 : 0 }, () => new Float32Array((bandEnd + 1) * 2))
  const residualHistory = leadHistory.map((a) => a.slice())
  const background = new Float32Array(bandEnd + 1)
  const attackSafe = new Float32Array(bandEnd + 1)
  const moving = new Float32Array(bandEnd + 1)
  const holdFrames = 4
  const recent = Array.from({ length: lookback ? holdFrames : 0 }, () => new Float32Array(bandEnd + 1))
  const harmonyMask = new Float32Array(bandEnd + 1)
  const leadHarmonics = new Float32Array(bandEnd + 1)
  const decayPower = new Float32Array(bandEnd + 1)

  // Keep the residual phase, residual envelope, and prominent lead peaks.
  // Read the whole history before overwriting the oldest slot.
  function remember(index: number, refPower: number) {
    if (!lookback) return
    const frame = leadHistory[index % lookback]
    const phase = phasors[index % phasors.length]
    const bed = residualHistory[index % lookback]
    for (let k = 1; k <= bandEnd; k++) {
      phase[2 * k] = mid[2 * k] - cached[2 * k]
      phase[2 * k + 1] = mid[2 * k + 1] - cached[2 * k + 1]
      bed[k] = music[k] + 0.5 * (music[k - 1] + music[k + 1])
      const p = vocalPower[k] + 0.4 * (vocalPower[k - 1] + vocalPower[k + 1])
      frame[k] =
        p *
        saturate((p / (refPower * size + 1e-9) - 0.00055) * 1500) *
        saturate((2 * p) / (p + bed[k] + 1e-9))
    }
  }

  // Estimate spacing from several partials, so a loud second harmonic
  // doesn't place the singer an octave too high.
  function fundamental() {
    let peak = 1e-8
    for (let k = 9; k < Math.min(bandEnd, Math.ceil(2500 / hz)); k++)
      peak = Math.max(peak, vocalPower[k])
    let best = 0,
      f0 = 0
    for (let f = 100 / hz; f < 530 / hz; f += 0.5) {
      let total = 0,
        hits = 0
      for (let h = 1; h <= 8; h++) {
        const k = Math.round(f * h)
        if (k < 1 || k + 1 >= bins) continue
        const p = vocalPower[k] + 0.55 * (vocalPower[k - 1] + vocalPower[k + 1])
        if (p > peak * 0.017) hits++
        total += Math.sqrt(p) / (1 + 0.15 * h)
      }
      if (hits >= 2 && total > best) {
        best = total
        f0 = f
      }
    }
    return f0
  }
  // Broaden the highest partials slightly for vibrato and pitch drift.
  function markHarmonics(target: Float32Array, f: number, strength: number) {
    for (let h = 1; h * f < bandEnd && h <= 22; h++) {
      const center = h * f,
        radius = 2.25 + 0.014 * center
      for (
        let k = Math.max(1, Math.ceil(center - radius));
        k <= Math.min(bandEnd, center + radius);
        k++
      ) {
        const x = (k - center) / radius
        target[k] = Math.max(target[k], strength * (1 - x * x))
      }
    }
  }
  // A sustained instrumental partial follows a predictable phase rotation.
  // Compare successive two-hop rotations without unwrapping the phase.
  function stationary(index: number, k: number) {
    if (index < 4) return 1
    const q = phasors[(index - 2) % 4],
      p = phasors[index % 4]
    const j = 2 * k,
      x = mid[j] - cached[j],
      y = mid[j + 1] - cached[j + 1]
    const a = x * q[j] + y * q[j + 1],
      b = y * q[j] - x * q[j + 1]
    const c = q[j] * p[j] + q[j + 1] * p[j + 1],
      d = q[j + 1] * p[j] - q[j] * p[j + 1]
    return 1 - saturate((energy(a - c, b - d) / (energy(a, b) + energy(c, d) + 1e-12) - 0.015) * 8)
  }
  function measure(index: number, active: number, refPower: number) {
    const f0 = active > 0 && refPower > 1e-6 ? fundamental() : 0
    leadHarmonics.fill(0)
    if (f0) markHarmonics(leadHarmonics, f0, 1)
    if (stem === 'voice') return 0
    harmonyMask.fill(0)
    recent[index % holdFrames].fill(0)
    decayPower.fill(0)
    background.fill(0)
    const near = residualHistory[(index + lookback - 1) % lookback]

    // Sample the preceding 370 ms at 44.1 kHz. A steady instrument
    // remains strong across the four observations. A vocal tail decays
    // from an earlier peak, including after the last dry syllable.
    for (let n = 4; n <= Math.min(index, lookback); n += 4) {
      const bed = residualHistory[(index - n) % lookback]
      for (let k = 1; k <= bandEnd; k++) background[k] += bed[k] * 0.25
    }
    for (let n = 2; n <= Math.min(index, lookback); n += 2) {
      const prev = leadHistory[(index - n) % lookback]
      const decay = 0.5 * Math.exp(-n * 0.16)
      for (let k = 1; k <= bandEnd; k++) decayPower[k] = Math.max(decayPower[k], prev[k] * decay)
    }
    // Suppress a tail only with broad evidence of overlap or a diffuse
    // stereo mix. A new attack raises high-frequency energy sharply.
    let match = 0,
      power = 0,
      wide = 0,
      evidence = 0,
      high = 0,
      highPast = 0
    for (let k = 1; k <= bandEnd; k++) {
      const level = music[k] + 0.5 * (music[k - 1] + music[k + 1])
      if (k * hz > 160) {
        match += Math.min(level, decayPower[k])
        if (level > refPower * size * 0.00016 + 0.04 && decayPower[k] > refPower * size * 0.0003 + 0.1)
          evidence++
        if (k * hz > 2000) {
          high += level
          if (index > 0) highPast += near[k]
        }
        power += level
        if (stereo[k] > refPower * size * 0.00002 + 0.08) wide++
      }
      const sustain = index < 4 ? 1 : saturate((background[k] / (level + 1e-9) - 0.11) * 2.5)
      const attack = index === 0 ? 0 : saturate((near[k] / (level + 1e-9)) * 3)
      attackSafe[k] = attack * (1 - stationary(index, k))
      moving[k] = (1 - sustain) * attackSafe[k]
    }
    const attackGuard = saturate((2 * highPast) / (high + 1e-9))
    const wet =
      saturate((match / (power + 1e-9) - 0.08) * 12) * saturate((evidence - 8) / 10) * attackGuard
    const spatial = saturate((wide - 64) / 66)
    const room = Math.max(wet, spatial)
    if (f0) findHarmony(index, active, refPower, f0, spatial)
    return room
  }

  function findHarmony(index: number, active: number, refPower: number, f0: number, spatial: number) {
    // Find a second harmonic series in the residual. Restrict the search
    // to a plausible harmony interval and ignore the lead's own harmonics.
    let best = 0,
      secondPitch = 0,
      movingHarmony = false
    for (let f = Math.max(150 / hz, 0.63 * f0); f < Math.min(620 / hz, 1.57 * f0); f += 0.5) {
      const intervalSize = Math.abs(12 * Math.log2(f / f0))
      if (intervalSize < 2.5 || intervalSize > 7.55) continue
      let hits = 0,
        movingHits = 0,
        score = 0
      for (let h = 1; h <= 7; h++) {
        const k = Math.round(f * h)
        if (k < 4 || k + 4 >= bins || k > bandEnd) continue
        if (leadHarmonics[k] > 0.6) continue
        const p = music[k] + 0.55 * (music[k - 1] + music[k + 1])
        const edge = music[k - 3] + music[k + 3] + 0.3 * (music[k - 4] + music[k + 4])
        const weight =
          (p / (p + edge + refPower * size * 0.0003)) *
          (0.48 + 0.52 * Math.max(moving[k], 0.72 * spatial, 0.85 * attackSafe[k] * (1 - spatial)))
        if (weight > 0.64 && p > refPower * size * 0.0008) {
          hits++
          if (attackSafe[k] > 0.55) movingHits++
        }
        score += (weight * Math.sqrt(Math.min(p / (refPower * size + 1e-10), 0.04))) / (1 + 0.15 * h)
      }
      // A long harmony can move in pitch while its average level stays
      // constant. Require several moving partials before releasing the
      // protection for a sustained instrument.
      const confidence = hits >= 3 ? 1 : hits === 2 ? 0.9 * spatial : 0
      if (score * confidence > best) {
        best = score * confidence
        secondPitch = f
        movingHarmony = movingHits >= 3
      }
    }
    // Release over three more hops. No output is fed back into the mask.
    if (secondPitch) {
      const current = recent[index % holdFrames]
      markHarmonics(current, secondPitch, active * saturate((best - 0.105) * 6))
      if (movingHarmony) {
        for (let k = 1; k <= bandEnd; k++) {
          if (current[k] > 0) moving[k] = Math.max(moving[k], 0.68 * attackSafe[k] * (1 - spatial))
        }
      }
    }
    for (let t = 0; t <= Math.min(index, holdFrames - 1); t++) {
      const curve = recent[(index - t) % holdFrames]
      for (let k = 1; k <= bandEnd; k++)
        harmonyMask[k] = Math.max(harmonyMask[k], curve[k] * (1 - 0.21 * t))
    }
  }

  // Apply the extra mask to the residual left by the first separation.
  // Keep the bass and bright percussion out of this second pass.
  function backingReduction(
    k: number,
    active: number,
    refPower: number,
    room: number,
    support: number,
    other: number,
    ratio: number,
    skirt: number,
    fringe: number,
  ) {
    const freq = k * hz
    if (k > bandEnd || freq <= 155) return 0
    const pass = band(k)
    const center = other / (other + stereo[k] * 0.8 + 1e-8)
    const residual = other + stereo[k] * 0.28 + 1e-8
    const delayed = decayPower[k] / (decayPower[k] + 0.4 * residual)
    const damp = saturate((28 * other) / (support + 1e-8))
    const echo = 0.88 * delayed * (1 - 0.55 * ratio) * damp
    const overlap = saturate((support + skirt) / (0.00012 * refPower * size + 0.0001))
    const harmony =
      0.92 *
      harmonyMask[k] *
      saturate((freq - 195) / 90) *
      saturate((2 * other) / (0.0002 * refPower * size + 1e-6)) *
      (1 - 0.8 * saturate((freq - 1300) / 1800))
    const unison = active * overlap * leadHarmonics[k] * 0.74 * saturate(fringe * 4)
    const aligned = saturate(decayPower[k] / (background[k] * 2 + residual * 0.5 + 1e-7))
    const width = stereo[k] / (stereo[k] + 0.2 * other + 1e-9)
    const group = Math.max(moving[k], 0.75 * width * attackSafe[k])
    return (
      pass *
      (0.7 + 0.3 * center) *
      Math.max(
        room * echo * attackSafe[k] * Math.max(moving[k], aligned),
        room * unison * group,
        harmony * group,
      )
    )
  }
  function band(k: number) {
    return saturate((k * hz - 155) / 102) * saturate((6200 - k * hz) / 1500)
  }

  // Solo mode only removes weak non-vocal detail. Never mix a detected
  // second singer into the lead or use the history to synthesize audio.
  function voiceReduction(
    k: number,
    active: number,
    ratio: number,
    spill: number,
    quiet: number,
    boost: number,
    shared: number,
    density: number,
  ) {
    if (k > bandEnd || k * hz <= 155) return 0
    const exposed = 1 - saturate((ratio - 0.035) * 4)
    return (
      band(k) *
      exposed *
      (1 - 0.92 * leadHarmonics[k] * active) *
      (1 - spill) *
      (0.71 + 0.24 * quiet) *
      (1 - 0.6 * saturate(boost * 5)) *
      saturate(Math.max(shared, quiet, ratio * 40, density * 0.8))
    )
  }

  return {
    lookback,
    warmup: lookback ? holdFrames - 1 : 0,
    bandEnd,
    remember,
    measure,
    backingReduction,
    voiceReduction,
  }
}
