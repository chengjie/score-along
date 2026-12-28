import type { PracticeReview } from './practiceReview'
import { mismatch } from './reviewAnalysis'
import type { Step } from './score'
import { scoreExcerpt } from './scoreRecording'
import { limit, rate, samples, type Tape } from './tape'

type Span = { start: number; end: number; total: number }

// Both downbeats have already been latency compensated by ScoreRecording.
// Include the earlier attack and later release in BOTH clips, preserving
// the timing differences a listener wants to hear.
export function reviewWindow(
  steps: Step[],
  previous: PracticeReview,
  current: PracticeReview,
  index?: number,
): Span | undefined {
  if (previous.id === current.id || mismatch(previous, current)) return
  const { left, right, bpm } = current
  if (!steps[left] || !steps[right]) return
  const beats = steps[right].start + steps[right].length - steps[left].start
  const seconds = (beats * (60000 / bpm)) / 1000
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > limit) return
  const total = Math.ceil(seconds * rate - 1e-7)
  if (index === undefined) return { start: 0, end: total, total }
  if (!Number.isInteger(index) || index < left || index > right) return
  while (index > left && steps[index].tieIn) index--
  const a = previous.notes[index - left]
  const b = current.notes[index - left]
  if (a?.index !== index || b?.index !== index) return
  const first = scoreExcerpt(steps, a, previous, seconds)
  const second = scoreExcerpt(steps, b, current, seconds)
  if (!first || !second) return
  const start = Math.floor(Math.min(first.from, second.from) * rate + 1e-7)
  const end = Math.min(total, Math.ceil(Math.max(first.to, second.to) * rate - 1e-7))
  if (start >= 0 && start < end) return { start, end, total }
}

export function matchesTape(
  review: PracticeReview,
  tape: Tape | undefined,
  total: number,
  now = Date.now(),
): tape is Tape {
  if (
    !tape ||
    tape.kind !== 'tape' ||
    !review.tape ||
    tape.id !== review.tape ||
    tape.reviewId !== review.id ||
    (tape.sheet !== undefined && tape.sheet !== review.sheet) ||
    (tape.harmonicaShift ?? 0) !== (review.harmonicaShift ?? 0) ||
    tape.bpm !== review.bpm ||
    tape.start !== 0 ||
    (tape.expires !== 0 && !(tape.expires > now)) ||
    typeof tape.audio !== 'string' ||
    tape.audio.length % 4
  )
    return false
  const padding = tape.audio.endsWith('==') ? 2 : tape.audio.endsWith('=') ? 1 : 0
  return (tape.audio.length * 3) / 4 - padding === total * 2
}

// Eight Base64 characters contain three 16-bit samples. Only decode the
// requested interval, even for a ten-minute take.
export function reviewSamples(tape: Tape, span: Span) {
  const from = Math.floor(span.start / 3)
  const to = Math.ceil(span.end / 3)
  const data = samples(tape.audio.slice(from * 8, to * 8))
  return data.subarray(span.start - from * 3, span.end - from * 3)
}
