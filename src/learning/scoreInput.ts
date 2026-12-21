import { createDetector, type Reading } from '../detector'
import { tapInput } from './tape'

export type ScoreSamples = (block: Float32Array, startMs: number, sampleRate: number) => void

// Grading needs every sample, even when the UI cannot draw every frame.
export async function tapScoreInput(
  ctx: AudioContext,
  input: MediaStream,
  read: (now: number, frame: Reading) => void,
  interrupted: () => void,
  muted?: (now: number) => boolean,
  beforeScoring?: (now: number) => boolean,
  onSamples?: ScoreSamples,
) {
  const track = input.getAudioTracks()[0]
  const rate = ctx.sampleRate
  // ~90 ms of pitch history, with four overlapping readings per window.
  const size = 2 ** Math.round(Math.log2(rate * 0.09))
  const data = new Float32Array(size)
  let detect = createDetector(size, rate)
  let filled = 0
  let active = true
  let idle: ReturnType<typeof setTimeout>
  function fail() {
    if (!active) return
    active = false
    clearTimeout(idle)
    interrupted()
  }
  function arm() {
    clearTimeout(idle)
    idle = setTimeout(fail, 1700)
  }
  function consume(block: Float32Array, at: number) {
    if (!active) return
    if (track.muted || track.readyState === 'ended' || ctx.state !== 'running') return fail()
    arm()
    // The final pitch reading can synchronously close the input. Deliver the
    // original block first, stamped at its first sample, before windowing.
    onSamples?.(block, anchor + 1000 * at, rate)
    for (let i = 0; active && i < block.length; i += size / 4) {
      const part = block.subarray(i, i + size / 4)
      data.copyWithin(0, part.length)
      data.set(part, size - part.length)
      filled = Math.min(size, filled + part.length)
      // Timestamp the centre of the real samples, excluding startup padding.
      const now = anchor + 1000 * (at + (i + part.length - filled / 2) / rate)
      read(now, detect(data, now, muted?.(now)))
    }
  }
  function skipLeadIn(_from: number, to: number) {
    if (!beforeScoring?.(anchor + 1000 * to)) return false
    // Never carry a previous pitch across even a discarded count-in gap.
    data.fill(0)
    filled = 0
    detect = createDetector(size, rate)
    return true
  }
  const detach = await tapInput(ctx, input, consume, fail, skipLeadIn)
  // Match the score's performance.now() downbeat once, never on message arrival.
  const anchor = performance.now() - ctx.currentTime * 1000
  arm()
  return () => {
    active = false
    clearTimeout(idle)
    detach()
  }
}
