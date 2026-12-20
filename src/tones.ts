// A reference is always one isolated pitch. These profiles provide pure tone and offline fallback.
export const toneLabels = {
  harmonica: '半音阶口琴',
  piano: '钢琴',
  guitar: '钢弦吉他',
  nylon: '尼龙吉他',
  flute: '长笛',
  violin: '小提琴',
  pure: '纯音',
} as const
export type Tone = keyof typeof toneLabels
export type ToneChoice = Tone | 'auto'
export type PracticeSound = 'harmonica' | 'piano' | 'guitar'
export const practiceSounds: PracticeSound[] = ['harmonica', 'piano', 'guitar']
export const toneKey = 'studio.referenceTone'
export function readTone(value: unknown): ToneChoice {
  return typeof value === 'string' && Object.hasOwn(toneLabels, value) ? (value as Tone) : 'auto'
}
export function resolveTone(choice: ToneChoice, instrument: string): Tone {
  if (choice !== 'auto') return choice
  return instrument === 'harmonica' || instrument === 'guitar' ? instrument : 'piano'
}

type Profile = {
  partials: number[]
  attack: number
  release: number
  decay: number
  brightnessLoss: number
  noise: number
}
const profiles: Record<Tone, Profile> = {
  // Amplitude of each harmonic, in order from the fundamental.
  harmonica: {
    partials: [1, 0.64, 0.72, 0.28, 0.36, 0.22, 0.27, 0.11, 0.15, 0.08, 0.085, 0.05, 0.05, 0.04, 0.025],
    attack: 0.036,
    release: 0.095,
    decay: 0.25,
    brightnessLoss: 0.09,
    noise: 0.022,
  },
  piano: {
    partials: [1, 0.62, 0.28, 0.19, 0.115, 0.075, 0.056, 0.044, 0.033, 0.02, 0.013, 0.01],
    attack: 0.004,
    release: 0.25,
    decay: 2.55,
    brightnessLoss: 0.93,
    noise: 0.075,
  },
  guitar: {
    partials: [1, 0.44, 0.11, 0.28, 0.21, 0.09, 0.13, 0.082, 0.055, 0.08, 0.043, 0.02, 0.018],
    attack: 0.002,
    release: 0.21,
    decay: 3.45,
    brightnessLoss: 0.52,
    noise: 0.11,
  },
  nylon: {
    partials: [1, 0.6, 0.31, 0.13, 0.1, 0.08, 0.04, 0.02],
    attack: 0.006,
    release: 0.23,
    decay: 3.2,
    brightnessLoss: 0.72,
    noise: 0.04,
  },
  flute: {
    partials: [1, 0.15, 0.065, 0.021, 0.015, 0.008],
    attack: 0.083,
    release: 0.18,
    decay: 0.33,
    brightnessLoss: 0.21,
    noise: 0.04,
  },
  violin: {
    partials: [
      1, 0.73, 0.46, 0.56, 0.32, 0.24, 0.19, 0.29, 0.15, 0.18, 0.14, 0.11, 0.12, 0.07, 0.047, 0.062,
      0.044, 0.03,
    ],
    attack: 0.115,
    release: 0.135,
    decay: 0.14,
    brightnessLoss: 0.04,
    noise: 0.028,
  },
  pure: { partials: [1], attack: 0.03, release: 0.12, decay: 6.6, brightnessLoss: 0, noise: 0 },
}
export const toneDuration = 1.08
// Render once per user gesture. Recursive oscillators keep the inner loop cheap
// and allow the upper partials of a plucked string to fade before the fundamental.
export function renderTone(tone: Tone, hz: number, rate: number) {
  if (
    !Number.isFinite(hz) ||
    !Number.isFinite(rate) ||
    rate < 16000 ||
    rate > 384000 ||
    hz < 20 ||
    hz >= rate * 0.46
  )
    throw RangeError('Invalid tuning reference')
  const p = profiles[tone]
  const samples = new Float32Array(Math.round(toneDuration * rate))
  const struck = tone === 'piano' || tone === 'guitar' || tone === 'nylon'
  const attack = Math.round(p.attack * rate)
  const release = Math.round(p.release * rate)
  let energy = 0
  for (let h = 1; h <= p.partials.length; h++) {
    // Piano string stiffness slightly stretches the overtones. Keep the
    // fundamental at the exact requested frequency for every instrument.
    const partial = hz * h * (tone === 'piano' ? Math.sqrt(1 + 0.00015 * (h * h - 1)) : 1)
    if (partial >= rate * 0.46) break
    // Roll off very high overtones where only a few samples remain per cycle.
    const rolloff = h === 1 ? 1 : 1 / Math.sqrt(1 + (partial / 5200) ** 6)
    const strength = p.partials[h - 1] * rolloff * Math.min(1, (rate * 0.46 - partial) / (rate * 0.1))
    energy += strength * strength
    const omega = (2 * Math.PI * partial) / rate
    const k = 2 * Math.cos(omega)
    const phase = (h - 1) * (tone === 'guitar' ? 1.8 : tone === 'violin' ? 2.3 : 0.57)
    let a = Math.sin(phase - omega),
      b = Math.sin(phase)
    let level = strength
    const loss = Math.exp(-(p.decay + p.brightnessLoss * (h - 1)) / rate)
    const rise = attack * (struck ? 1 : 1 + 0.1 * (h - 1))
    for (let i = 0; i < samples.length; i++) {
      samples[i] += level * b * (i < rise ? i / rise : 1)
      const next = k * b - a
      a = b
      b = next
      level *= loss
    }
  }
  // A soft, filtered air/hammer transient gives the attack a different texture.
  let seed = 19,
    fast = 0,
    slow = 0,
    noise = p.noise
  const noiseLoss = Math.exp(-(struck ? 110 : 1.6) / rate)
  const hi = 1 - Math.exp((-2 * Math.PI * (tone === 'guitar' ? 5400 : 3300)) / rate)
  const lo = 1 - Math.exp((-2 * Math.PI * 850) / rate)
  const gain = (struck ? 0.158 : 0.104) / Math.sqrt(energy)
  let peak = 0
  for (let i = 0; i < samples.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const white = seed / 2147483648 - 1
    fast += hi * (white - fast)
    slow += lo * (white - slow)
    const tail = Math.min(1, (samples.length - 1 - i) / release)
    const breath = noise * (fast - slow) * Math.min(i / (rate * 0.002), 1)
    noise *= noiseLoss
    const swell = tone === 'violin' ? 1 + 0.045 * Math.sin((2 * Math.PI * 5.3 * i) / rate) : 1
    samples[i] = gain * (samples[i] * swell + breath) * tail * tail * (3 - 2 * tail)
    peak = Math.max(peak, Math.abs(samples[i]))
  }
  if (peak > 0.32) for (let i = 0; i < samples.length; i++) samples[i] *= 0.32 / peak
  return samples
}
