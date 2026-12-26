import { copyInput, limit, rate } from './tape'
import type { NoteResult, Sound } from './follow'
import type { Step } from './score'

export type ScoreExcerpt = { index: number; from: number; to: number }

type TakeTiming = { left: number; right: number; bpm: number }

// A click on the score plays only the performed sound, including a tied
// continuation. For a rest or missed attack, let the player hear exactly
// what the microphone captured during the written interval.
export function scoreNoteClip(
  steps: Step[],
  index: number,
  { left, right, bpm, matched }: TakeTiming & { matched: ReadonlyMap<number, Sound> },
  seconds: number,
): ScoreExcerpt | undefined {
  const step = steps[index]
  if (!step || index < left || index > right || seconds <= 0) return
  const start = ((step.start - steps[left].start) * 60) / bpm
  if (start >= seconds) return
  const hit = matched.get(index)
  const from = Math.max(0, hit ? hit.begin / 1000 : start)
  const to = Math.min(seconds, hit ? hit.end / 1000 : start + (step.length * 60) / bpm)
  if (to > from) return { index, from, to }
}

// Recorded time starts at the selected downbeat, after count-in and latency
// compensation. Use the completed take's tempo even if the next run is faster.
export function scoreExcerpt(
  steps: Step[],
  note: NoteResult,
  { left, right, bpm }: TakeTiming,
  seconds: number,
): ScoreExcerpt | undefined {
  const { index, delay, duration } = note
  if (seconds <= 0 || index < left || index > right || !steps[index]) return
  const beat = 60 / bpm
  const start = (steps[index].start - steps[left].start) * beat
  if (start >= seconds) return
  let end = index
  // A separate extra attack on a continuation belongs to that written step.
  if (index === left || !steps[index].tieIn) {
    while (end < right && steps[end + 1].tieIn) end++
  }
  const expectedEnd = (steps[end].start + steps[end].length - steps[left].start) * beat
  const actual = start + (delay ?? 0) / 1000
  const padding = Math.min(0.8, Math.max(0.4, beat))
  return {
    index,
    from: Math.max(0, Math.min(start, actual) - padding),
    to: Math.min(seconds, Math.max(expectedEnd, actual + duration / 1000) + padding),
  }
}

// The judge owns the microphone and checks continuity. Retain only the
// selected bars, using its latency-compensated downbeat and sample clock.
export class ScoreRecording {
  private readonly data: Int16Array
  private length = 0
  readonly limited: boolean

  constructor(
    private readonly originMs: number,
    durationMs: number,
  ) {
    this.limited = durationMs > limit * 1000
    this.data = new Int16Array(Math.ceil(Math.min(limit, durationMs / 1000) * rate - 1e-7))
  }

  write(block: Float32Array, startMs: number, sampleRate: number) {
    if (this.length === this.data.length) return
    const offset = (startMs - this.originMs) / 1000
    if (offset >= this.data.length / rate || offset + block.length / sampleRate <= 0) return
    this.length = copyInput(this.data, block, sampleRate, offset)
  }

  get elapsed() {
    return this.length / rate
  }
  get complete() {
    return this.length === this.data.length
  }
  get audio() {
    if (!this.length || (!this.complete && this.elapsed < 0.25)) return
    return this.data.subarray(0, this.length)
  }
}
