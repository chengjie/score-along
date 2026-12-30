import type { VocalNote } from './vocalImport'

const neighbours = [-3, -2, -1, 1, 2, 3]

function reliable(note: VocalNote) {
  return note.risk === 'pass' || (note.risk === undefined && (note.confidence ?? 0) >= 0.65)
}

// Compare the six surrounding attacks in local time. A small change in
// singing tempo is fine, but pauses, subdivisions and different endings matter.
function sameRhythm(notes: readonly VocalNote[], i: number, j: number) {
  const early = Math.min(i, j)
  const late = Math.max(i, j)
  if (
    late - early < 7 ||
    notes[late - 3].start - notes[early + 3].end < 1 ||
    notes[late - 3].start - notes[early - 3].start < 6
  )
    return false
  const span = (k: number) => notes[k + 3].start - notes[k - 3].start
  const scale = span(i) / span(j)
  if (scale < 0.88 || scale > 1 / 0.88) return false
  let previous = -3
  for (const k of neighbours) {
    const a = notes[i + k]
    const b = notes[j + k]
    const step = a.start - notes[i + previous].start
    const other = (b.start - notes[j + previous].start) * scale
    if (Math.abs(step - other) > 0.06 + 0.14 * Math.min(step, other)) return false
    const length = a.end - a.start
    const duration = (b.end - b.start) * scale
    if (Math.abs(length - duration) > 0.08 + 0.2 * Math.min(length, duration)) return false
    previous = k
  }
  return true
}

// Use unmodified evidence only. The queried pitch never participates in
// its own context key or vote, so a proposed correction cannot spread.
export function repeatedPitches(notes: readonly VocalNote[]): Map<number, number> {
  const contexts = new Map<string, number[]>()
  for (let i = 3; i + 3 < notes.length; i++) {
    const window = notes.slice(i - 3, i + 4)
    if (
      window.some((n, k) => {
        const gap = k ? n.start - window[k - 1].end : 0
        return !(n.start >= 0 && n.end > n.start && Number.isFinite(n.end) && gap >= -1e-6 && gap <= 1)
      })
    )
      continue
    const pitches = neighbours.map((k) => notes[i + k].midi)
    if (new Set(pitches).size < 3 || pitches.some((m) => !Number.isInteger(m) || m < 0 || m > 127))
      continue
    const key = pitches.join(',')
    const matches = contexts.get(key)
    if (matches) matches.push(i)
    else contexts.set(key, [i])
  }

  const result = new Map<number, number>()
  for (const matches of contexts.values()) {
    // A short, endlessly cycling figure is ambiguous. Bound the comparison
    // cost even for dense repeated patterns in a ten-minute recording.
    if (matches.length < 2 || matches.length > 32) continue
    for (const i of matches) {
      let vote: number | undefined
      for (const j of matches) {
        if (i === j || !reliable(notes[j]) || !sameRhythm(notes, i, j)) continue
        const { midi } = notes[j]
        if (!Number.isInteger(midi) || midi < 0 || midi > 127) continue
        if (vote !== undefined && vote !== midi) {
          vote = undefined
          break
        }
        vote = midi
      }
      if (vote !== undefined) result.set(i, vote)
    }
  }
  return result
}
