import { harmonicGuide } from './musicOvertones'
import FFT from 'fft.js'

// Both separators retain the original gain, phase and sample-zero of the
// centred lead. Subtract the same signal on each channel to preserve L - R.
// At 44.1 kHz the two supported caches need just 441 or 2 fractional phases.
const radius = 8
function phases(rate: number, output: number) {
  let a = output,
    b = rate
  while (b) [a, b] = [b, a % b]
  const count = output / a
  return Array.from({ length: count }, (_, i) => {
    const offset = ((i * (rate / a)) % count) / count
    const weights = Float32Array.from({ length: 2 * radius }, (_, j) => {
      const x = Math.PI * (j - radius + 1 - offset)
      return x === 0 ? 1 : (Math.sin(x) / x) * (0.5 + 0.5 * Math.cos(x / radius))
    })
    const sum = weights.reduce((s, weight) => s + weight, 0)
    return weights.map((weight) => weight / sum)
  })
}

// Use a globally anchored STFT, with enough context on each side that
// the same sample is identical in a loop, after a seek or across blocks.
const size = 4096
const hop = size / 4
const bins = size / 2 + 1
const hann = Float32Array.from(
  { length: size },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size),
)
const saturate = (x: number) => Math.max(0, Math.min(1, x))
const energy = (x: number, y: number) => x * x + y * y
export type Stem = 'backing' | 'voice'

function separator(song: AudioBuffer, lead: AudioBuffer, stem: Stem) {
  const l = song.getChannelData(0)
  const r = song.numberOfChannels > 1 ? song.getChannelData(1) : l
  const rate = lead.sampleRate
  const sampleRate = song.sampleRate
  const filters = phases(rate, sampleRate)
  const voice = lead.getChannelData(0)
  const fft = new FFT(size)
  const mid = fft.createComplexArray(),
    side = fft.createComplexArray(),
    cached = fft.createComplexArray(),
    inverse = fft.createComplexArray()
  const frame = new Float32Array(size),
    diff = new Float32Array(size),
    ref = new Float32Array(size)
  const vocalPower = new Float64Array(bins),
    music = new Float64Array(bins),
    stereo = new Float64Array(bins)
  const hz = sampleRate / size

  const guide = harmonicGuide({ hz, size, stem, mid, cached, vocalPower, music, stereo })
  function upsample(first: number, last: number) {
    const out = new Float32Array(last - first)
    for (let i = Math.max(0, first); i < Math.min(last, song.length); i++) {
      const weights = filters[i % filters.length]
      const from = Math.floor((i * rate) / sampleRate) - radius + 1
      const end = Math.min(weights.length, voice.length - from)
      let vocal = 0
      for (let j = Math.max(0, -from); j < end; j++) vocal += voice[from + j] * weights[j]
      out[i - first] = vocal
    }
    return out
  }
  function estimate(mixPower: number, refPower: number) {
    let dryPeak = 0,
      cleanPower = 0,
      highVoice = 0,
      highMix = 0,
      peak = 0,
      overlap = 0,
      isolatedPower = 0,
      remainingPower = 0,
      voicedPower = 0,
      overlapBins = 0,
      sideBins = 0
    let leadDot = 0,
      leadPower = 0,
      leadResidual = 0,
      backingDot = 0,
      backingPower = 0,
      backingLeak = 0
    for (let k = 0; k < bins; k++) {
      const j = 2 * k
      vocalPower[k] = energy(cached[j], cached[j + 1])
      music[k] = energy(mid[j] - cached[j], mid[j + 1] - cached[j + 1])
      stereo[k] = energy(side[j], side[j + 1])
      if (k * hz > 80 && k * hz < 6600) {
        const rv = music[k],
          vv = vocalPower[k]
        if (stereo[k] > 0.000002 * mixPower * size) sideBins++
        overlap += Math.min(vv, rv)
        remainingPower += rv
        voicedPower += vv
        if (vv < rv * 0.0001) {
          isolatedPower += rv
          dryPeak = Math.max(dryPeak, rv)
        }
        if (vv < rv * 0.00001) cleanPower += rv
        // Fit only strongly in-phase bins dominated by one source. A
        // single shared harmonic is not evidence of a global gain error.
        const dot = (mid[j] - cached[j]) * cached[j] + (mid[j + 1] - cached[j + 1]) * cached[j + 1]
        if (rv < 0.16 * vv && dot > 0 && dot * dot > 0.96 * vv * rv) {
          leadDot += dot
          leadPower += vv
          leadResidual += rv
        }
        if (vv < 0.08 * rv && dot > 0 && dot * dot > 0.96 * vv * rv) {
          backingDot += dot
          backingPower += rv
          backingLeak += vv
        }
        if (vv > 0.01 * rv && rv > 0.01 * vv && rv > 0.000002 * mixPower * size) overlapBins++
      }
      if (k * hz > 3800 && k * hz < 6400) {
        highVoice += vocalPower[k]
        peak = Math.max(peak, vocalPower[k])
        highMix += music[k] + stereo[k]
      }
    }

    // Squared coherence and energy coverage gate each least-squares fit.
    // If the residual contains b times the lead, and the cache contains
    // l times the backing, invert the two gains with 1/(1 - b*l).
    const underestimate =
      saturate(((leadDot * leadDot) / (leadPower * leadResidual + 1e-14) - 0.86) * 9) *
      saturate(3 * (leadPower / (voicedPower + 1e-10) - 0.28))
    const spill =
      saturate(((backingDot * backingDot) / (backingPower * backingLeak + 1e-14) - 0.88) * 10) *
      saturate(3 * (backingPower / (remainingPower + 1e-10) - 0.24))
    const boost = underestimate * Math.min(0.36, leadDot / (leadPower + 1e-12))
    const leak = spill * Math.min(0.24, backingDot / (backingPower + 1e-12))
    const norm = 1 / (1 - boost * leak)

    // Count occupied, overlapping bins. Leave already isolated instruments
    // alone, including a strong attack in a single narrow band.
    const density = saturate((overlapBins - 48) / 75)
    // In a dense stereo mix there may be a prominent isolated instrument
    // alongside residual vocals. Protect that instrument locally, without
    // disabling separation for the entire frame.
    const diffuse = density * saturate((sideBins - 48) / 100)
    const isolated = saturate((isolatedPower / (remainingPower + 1e-10) - 0.19) * 4) * (1 - density)
    const cleanDominance = saturate(
      (Math.max(cleanPower, 2 * dryPeak) / (remainingPower + 1e-10) - 0.18) * 5,
    )
    const quiet =
      saturate(1 - refPower / (0.012 * mixPower + 1e-9)) * saturate(1 - refPower / (0.00025 * size))
    const shared =
      saturate((overlap / (refPower * size + 1e-16) - 0.0002) * 500) *
      (1 - Math.max(isolated, cleanDominance * (1 - diffuse))) *
      (1 - underestimate)
    const active = saturate((refPower / (mixPower + 1e-10) - 0.015) * 12)
    // During quiet gaps attenuate only bins already dominated by music.
    // A soft but isolated syllable should keep its level.
    const gap = stem === 'voice' ? quiet * (1 - underestimate) * (1 - spill) : 0
    // The backing can still have a tail after the cache falls silent.
    if (stem === 'voice' && !shared && !boost && !leak && !gap) return

    // A broad 3.8–6.4 kHz cue supports restoring some centred sibilance
    // from the original above the cache bandwidth. Reject wide cymbals.
    const consonant =
      saturate((highVoice / (peak + 1e-9) - 3) * 0.1) *
      saturate((2 * highVoice) / (highMix + highVoice + 1e-9) - 0.2) *
      saturate(highVoice / (refPower * size * 0.02 + 1e-16))
    return { boost, leak, norm, density, quiet, shared, active, spill, gap, consonant }
  }

  // Work on the correction only. The original cache stays sample-aligned
  // and is used unchanged when there is no evidence for an adjustment.
  function correct(gains: NonNullable<ReturnType<typeof estimate>>, room: number, refPower: number) {
    const { boost, leak, norm, density, quiet, shared, active, spill, gap, consonant } = gains
    const compensate = norm * boost * (1 + leak)
    const suppress = norm * leak * (1 + boost)
    for (let k = 0; k < bins; k++) {
      const j = k * 2
      const freq = k * hz
      const adjacentVoice = (k > 0 ? vocalPower[k - 1] : 0) + (k + 1 < bins ? vocalPower[k + 1] : 0)
      const adjacentMusic = (k > 0 ? music[k - 1] : 0) + (k + 1 < bins ? music[k + 1] : 0)
      const support = vocalPower[k] + 0.08 * adjacentVoice
      const other = music[k] + 0.08 * adjacentMusic
      const ratio = support / (support + other + 0.32 * stereo[k] + 1e-9)
      const band = saturate((freq - 85) / 95)
      // Only widen around lead peaks when the spectra overlap broadly.
      // Taper near the bass and protect off-centre instruments.
      const near =
        k >= 3 && k + 3 < bins
          ? vocalPower[k - 2] + vocalPower[k + 2] + vocalPower[k - 3] + vocalPower[k + 3]
          : 0
      const skirt = 0.19 * near * density
      const fringe = (support + skirt) / (support + skirt + other + 0.8 * stereo[k] + 1e-9)
      const recover = active * band * saturate((ratio - 0.44) * 2.1)
      const secondary = density * active * band * (1 - 0.96 * spill) * saturate((fringe - 0.08) * 2.3)
      const remove = (1 - saturate((ratio - 0.018) * 9)) * (1 - 0.22 * active)
      const sibilance =
        (consonant * saturate((freq - 6300) / 1200) * saturate((14000 - freq) / 3500) * music[k]) /
        (music[k] + 2 * stereo[k] + 1e-8)
      // Use the narrower mask for the solo voice. The backing tolerates
      // removing more doubled vocals without adding them to the solo.
      const recoverGain =
        stem === 'voice'
          ? Math.min(1, recover * 0.24 * density + 0.48 * sibilance)
          : Math.min(1, Math.max(0.93 * recover * density, 0.97 * secondary) + 0.94 * sibilance)
      const trimGain =
        stem === 'voice'
          ? Math.max(0.94 * remove, 0.72 * quiet) * (1 - spill)
          : 0.85 * remove * (1 - spill) * (1 - 0.94 * density * active)
      const attenuation = Math.max(shared * trimGain, 0.62 * gap * remove)
      const extra =
        stem === 'voice'
          ? guide.voiceReduction(k, active, ratio, spill, quiet, boost, shared, density)
          : guide.backingReduction(k, active, refPower, room, support, other, ratio, skirt, fringe)
      for (let i = j; i < j + 2; i++) {
        const z = cached[i],
          a = mid[i] - z
        const correction = compensate * z - suppress * a + shared * recoverGain * a - attenuation * z
        cached[i] = correction + extra * (stem === 'voice' ? -z - correction : a - correction)
      }
    }
  }

  return (first: number, last: number) => {
    const lo = Math.max(0, (Math.floor(first / hop) - 3) * hop)
    const hi = Math.ceil(last / hop) * hop
    // Rebuild the short harmony release and its input history even on seek.
    const context = Math.max(0, lo - guide.warmup * hop)
    const begin = Math.max(0, context - guide.lookback * hop)
    const base = upsample(begin, Math.min(song.length, hi + size - hop))
    // Only complete windows contribute. At the song boundaries this
    // naturally fades to the unmodified, interpolated estimate.
    const clean = base.slice(first - begin, last - begin)
    for (let start = begin; start < hi && start + size <= song.length; start += hop) {
      let mixPower = 0,
        refPower = 0
      for (let j = 0; j < size; j++) {
        const pos = start + j
        const a = l[pos]
        const b = r[pos]
        frame[j] = (a + b) * 0.5 * hann[j]
        diff[j] = (a - b) * 0.5 * hann[j]
        ref[j] = base[pos - begin] * hann[j]
        mixPower += frame[j] * frame[j]
        refPower += ref[j] * ref[j]
      }
      const index = (start - begin) / hop
      if (refPower < 1e-11 && stem === 'voice') continue
      fft.realTransform(cached, ref)
      fft.realTransform(mid, frame)
      if (start < context) {
        for (let k = 0; k <= guide.bandEnd + 1; k++) {
          vocalPower[k] = energy(cached[2 * k], cached[2 * k + 1])
          music[k] = energy(mid[2 * k] - cached[2 * k], mid[2 * k + 1] - cached[2 * k + 1])
        }
        guide.remember(index, refPower)
        continue
      }
      fft.realTransform(side, diff)
      const gains = estimate(mixPower, refPower)
      if (!gains) continue
      const room = guide.measure(index, gains.active, refPower)
      guide.remember(index, refPower)
      if (start < lo) continue
      correct(gains, room, refPower)
      fft.completeSpectrum(cached)
      fft.inverseTransform(inverse, cached)
      // Four overlapping squared Hann windows sum to 3/2.
      for (let i = Math.max(0, first - start); i < size && start + i < last; i++) {
        clean[start + i - first] += inverse[2 * i] * hann[i] * (2 / 3)
      }
    }
    return clean
  }
}

// Bound the live working set even for a ten-minute song.
export function* backingBlocks(
  song: AudioBuffer,
  lead: AudioBuffer,
  first: number,
  last: number,
  stem: Stem = 'backing',
) {
  const sampleRate = song.sampleRate
  const numberOfChannels = stem === 'voice' ? 1 : song.numberOfChannels
  const channels = Array.from({ length: numberOfChannels }, (_, i) => song.getChannelData(i))
  const render = separator(song, lead, stem)
  for (let start = first; start < last; start += 4 * sampleRate) {
    const length = Math.min(last - start, 4 * sampleRate)
    const block = new AudioBuffer({ sampleRate, numberOfChannels, length })
    const values = render(start, start + length)
    const output = channels.map((_, i) => block.getChannelData(i))
    for (let i = 0; i < length; i++) {
      let vocal = values[i]
      if (stem === 'voice') {
        output[0][i] = Math.min(1, Math.max(-1, vocal))
        continue
      }
      const frame = start + i
      if (numberOfChannels === 2) {
        const l = channels[0][frame],
          r = channels[1][frame]
        vocal = Math.max(Math.max(l, r) - 1, Math.min(Math.min(l, r) + 1, vocal))
      }
      for (let c = 0; c < numberOfChannels; c++)
        output[c][i] = Math.max(-1, Math.min(1, channels[c][frame] - vocal))
    }
    yield { start, block }
  }
}
