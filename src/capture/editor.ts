import { tr } from '../i18n'
import FFT from 'fft.js'
import { prepare, type Take } from './process'
export type Cut = { start: number; end: number; loop: number }
export type Source = { samples: Float32Array; rate: number; hz: number }
export function bounds(t: Take): Cut {
  return { start: 0, end: t.pcm.length, loop: t.loop }
}
export function editable(t: Take): Source {
  return { samples: Float32Array.from(t.pcm, (x) => x / 32768), rate: t.rate, hz: t.hz }
}
export function edit(source: Source, cut: Cut) {
  const { start, end, loop } = cut,
    { samples, rate, hz } = source
  if (
    ![start, end, loop].every(Number.isInteger) ||
    start < 0 ||
    end > samples.length ||
    end - start < rate ||
    end - start > 2.31 * rate ||
    loop - start < 0.2 * rate ||
    end - loop < 0.5 * rate
  )
    throw Error(tr('editor.invalidTrimRangeOrLoopPoint'))
  return prepare(samples, rate, hz, start, end, start, loop)
}
// Estimate broadband noise from the quiet lead-in. Overlap/add Hann windows
// with a bounded spectral gain so the reed's harmonics are never gated off.
export function clean(samples: Float32Array, room: Float32Array) {
  const size = 1024,
    hop = size / 2,
    fft = new FFT(size)
  const window = Float64Array.from({ length: size }, (_, i) =>
    Math.sqrt(0.5 - 0.5 * Math.cos((i * 2 * Math.PI) / size)),
  )
  const bins = fft.createComplexArray(),
    inverse = fft.createComplexArray()
  const energy = () =>
    Array.from({ length: hop + 1 }, (_, k) => bins[2 * k] ** 2 + bins[2 * k + 1] ** 2)
  const spectra: number[][] = []
  for (let i = 0; i + size <= room.length; i += hop) {
    fft.realTransform(
      bins,
      window.map((w, k) => w * room[i + k]),
    )
    spectra.push(energy())
  }
  if (!spectra.length) return samples.slice()
  const noise = Float64Array.from(
    { length: hop + 1 },
    (_, k) => spectra.map((v) => v[k]).sort((a, b) => a - b)[spectra.length >> 1],
  )
  const output = new Float32Array(samples.length)
  for (let i = -hop; i < samples.length; i += hop) {
    fft.realTransform(
      bins,
      window.map((w, k) => w * (samples[i + k] ?? 0)),
    )
    const power = energy()
    for (let k = 0; k <= hop; k++) {
      const gain = Math.max(0.5, Math.sqrt(Math.max(0, 1 - (1.6 * noise[k]) / (power[k] + 1e-12))))
      bins[2 * k] *= gain
      bins[2 * k + 1] *= gain
    }
    fft.completeSpectrum(bins)
    fft.inverseTransform(inverse, bins)
    for (let k = Math.max(0, -i); k < size && i + k < samples.length; k++)
      output[i + k] += inverse[2 * k] * window[k]
  }
  return output
}
