import type { VocalNote } from './vocalImport'

type Note = VocalNote & { reviewed?: boolean }
export function reviewRisk(note: Note): NonNullable<VocalNote['risk']> {
  if (note.reviewed) return 'pass'
  if (note.risk) return note.risk
  // Keep the previous threshold for lightweight, solo and partial analyses.
  if (note.confidence == null || note.confidence >= 0.65) return 'pass'
  return note.review === 'pitch' || note.review === 'backing' || note.confidence < 0.38
    ? 'high'
    : 'check'
}

export type ReviewPhrase = {
  first: number
  last: number
  start: number
  end: number
  pending: number[]
  high: boolean
}

// Partition the timeline independently of any confirmations. A filter changes
// the notes an action can touch, never the context heard around those notes.
export function reviewPhrases(notes: readonly Note[], highOnly = false): ReviewPhrase[] {
  const high: ReviewPhrase[] = []
  const rest: ReviewPhrase[] = []
  for (let first = 0; first < notes.length;) {
    let last = first
    while (
      last + 1 < notes.length &&
      notes[last + 1].start - notes[last].end < 0.45 - 1e-8 &&
      notes[last + 1].end - notes[first].start <= 4.5 + 1e-8
    )
      last++
    const pending = []
    let urgent = false
    for (let i = first; i <= last; i++) {
      const risk = reviewRisk(notes[i])
      if (risk === 'high') urgent = true
      if (risk === 'high' || (!highOnly && risk === 'check')) pending.push(i)
    }
    if (pending.length) {
      const target = urgent ? high : rest
      target.push({
        first,
        last,
        pending,
        high: urgent,
        start: Math.max(0, notes[first].start - 0.15),
        end: notes[last].end + 0.15,
      })
    }
    first = last + 1
  }
  return high.concat(rest)
}
