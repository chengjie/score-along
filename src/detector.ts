import { PitchDetector } from 'pitchy'
import { createJumpGate, smoothPitch } from './utils/pitchSmoothing'

export type Signal = 'quiet' | 'unclear' | 'reference' | 'voiced'
export type Reading = { hz: number | null; signal: Signal; db: number }

// One tracker per input stream. The caller owns the reusable analysis buffer.
export function createDetector(size: number, rate: number, options?: { shortNotes?: boolean }) {
  const detector = PitchDetector.forFloat32Array(size)
  const gate = createJumpGate()
  let previous: number | null = null
  return (data: Float32Array, now: number, muted = false): Reading => {
    let energy = 0
    for (const value of data) energy += value * value
    const rms = Math.sqrt(energy / data.length)
    let level = rms
    if (options?.shortNotes) {
      // The timestamp is the centre of the pitch window. A brief separation
      // between repeated notes can disappear in the full-window average.
      const width = data.length / 4
      let centre = 0
      for (let i = (data.length - width) / 2; i < (data.length + width) / 2; i++)
        centre += data[i] * data[i]
      level = Math.sqrt(centre / width)
    }
    const db = Math.round(20 * Math.log10(Math.max(1e-5, level)))
    function reject(signal: Signal): Reading {
      previous = null
      gate.reset()
      return { signal, db, hz: null }
    }
    if (muted) return reject('reference')
    if (Math.min(rms, level) < 0.005) return reject('quiet')
    const [pitch, clarity] = detector.findPitch(data, rate)
    if (!Number.isFinite(pitch) || !(clarity >= 0.9) || pitch < 60 || pitch > 4500)
      return reject('unclear')
    // A sixteenth can be as short as the jump gate itself. On short-note
    // scores the follower confirms stable attacks using their own clock.
    if (options?.shortNotes) return { signal: 'voiced', db, hz: pitch }
    const accepted = gate.push(pitch, now)
    if (accepted === null) return { signal: 'unclear', db, hz: null }
    previous = smoothPitch(previous, accepted)
    return { signal: 'voiced', db, hz: previous }
  }
}
