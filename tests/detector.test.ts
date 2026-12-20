import { expect, test } from 'vitest'
import { createDetector } from '../src/detector'
import { reference, holes, harp } from '../src/music'
import { frequencyToCents } from '../src/utils/noteUtils'

// Independent numerical calibration windows only. No output device, recording or audio file.
function probe(sampleRate: number, hz: number) {
  return Float32Array.from(
    { length: 4096 },
    (_, i) => 0.25 * Math.sin((2 * Math.PI * hz * i) / sampleRate),
  )
}
test.each([44100, 48000])('calibration for C solo positions and voice range at %i Hz', (rate) => {
  const midis = new Set([40, 45, 57, 69])
  for (const top of [true, false])
    for (const slide of [true, false])
      for (const draw of [true, false])
        for (const hole of holes) midis.add(harp({ hole, draw, slide }, top))
  const detect = createDetector(4096, rate)
  const zero = new Float32Array(4096)
  for (const midi of midis) {
    detect(zero, 0)
    const freq = reference(midi, 440)
    const frame = detect(probe(rate, freq), 100)
    expect(frame.signal, 'MIDI ' + midi).toBe('voiced')
    expect(Math.abs(frequencyToCents(frame.hz!, freq)), 'MIDI ' + midi).toBeLessThanOrEqual(5)
  }
})
test('distinguishes quiet input, noise and reference suppression', () => {
  const detect = createDetector(4096, 48000)
  expect(detect(new Float32Array(4096), 0).signal).toBe('quiet')
  expect(detect(probe(48000, 440), 10, true)).toMatchObject({ signal: 'reference', hz: null })
  let seed = 31
  const noise = Float32Array.from(
    { length: 4096 },
    () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5,
  )
  expect(detect(noise, 20)).toMatchObject({ signal: 'unclear', hz: null })
})
