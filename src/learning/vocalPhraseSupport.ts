import type { VocalNote } from './vocalImport'

type Phrase = { index: number; anchors: VocalNote[]; ornament: boolean }

function validPitch(midi: number) {
  return Number.isInteger(midi) && midi >= 0 && midi <= 127
}

// Align seven attacks, including the timing (but never the pitch) of the
// target. Compare both individual intervals and their drift from the centre.
function aligned(a: Phrase, b: Phrase) {
  if (a.ornament && b.ornament) return false
  const [x, y] = a.index < b.index ? [a.anchors, b.anchors] : [b.anchors, a.anchors]
  if (y[0].start - x[6].end < 1 || y[0].start - x[0].start < 6) return false
  const scale = (x[6].start - x[0].start) / (y[6].start - y[0].start)
  if (scale < 0.8 || scale > 1.25) return false
  for (let k = 0; k < 7; k++) {
    const dx = x[k].start - x[3].start
    const dy = (y[k].start - y[3].start) * scale
    if (Math.abs(dx - dy) > 0.14) return false
    const length = x[k].end - x[k].start
    const other = (y[k].end - y[k].start) * scale
    if (Math.abs(length - other) > 0.1 + 0.22 * Math.min(length, other)) return false
    if (k === 0) continue
    const step = x[k].start - x[k - 1].start
    const beat = (y[k].start - y[k - 1].start) * scale
    if (Math.abs(step - beat) > 0.08 + 0.17 * Math.min(step, beat)) return false
  }
  return true
}

// Take a snapshot before re-grading. The map is supporting evidence only:
// a repeated verse can intentionally change the note in the middle.
export function phraseSupport(notes: readonly VocalNote[]): Map<number, number> {
  const phrases = new Map<string, Phrase[]>()
  for (let start = 0; start + 6 < notes.length; start++) {
    const span = notes.slice(start, start + 8)
    const invalid = span.findIndex((n, k) => {
      const gap = k ? n.start - span[k - 1].end : 0
      return !(n.start >= 0 && n.end > n.start && Number.isFinite(n.end) && gap >= -1e-6 && gap <= 1)
    })
    if (invalid >= 0 && invalid < 7) continue
    // Either use seven consecutive attacks, or skip one short, attached
    // ornament inside eight attacks. Retain three whole anchors on each side.
    for (let skip = 0; skip <= 6; skip++) {
      if (skip) {
        if (span.length < 8 || invalid === 7) break
        const n = span[skip]
        const gap = Math.min(n.start - span[skip - 1].end, span[skip + 1].start - n.end)
        if (!validPitch(n.midi) || n.end - n.start > 0.18 || gap > 0.07) continue
      }
      const anchors = skip ? span.filter((_, k) => k !== skip) : span.slice(0, 7)
      const pitches = anchors.filter((_, k) => k !== 3).map((n) => n.midi)
      if (!pitches.every(validPitch) || new Set(pitches).size < 3) continue
      const key = pitches.join(',')
      const index = start + (skip && skip <= 3 ? 4 : 3)
      const group = phrases.get(key) ?? []
      // A saturated key is ambiguous. Keep one overflow entry to mark it.
      if (group.length <= 32) group.push({ index, anchors, ornament: !!skip })
      phrases.set(key, group)
    }
  }

  const votes = new Map<number, number>()
  const conflicts = new Set<number>()
  for (const group of phrases.values()) {
    if (group.length < 2 || group.length > 32) continue
    for (const source of group) {
      const n = source.anchors[3]
      if (n.risk !== 'pass' || n.review || n.auto || !validPitch(n.midi)) continue
      for (const query of group) {
        if (source.index === query.index || !aligned(source, query)) continue
        const old = votes.get(query.index)
        if (old !== undefined && old !== n.midi) conflicts.add(query.index)
        votes.set(query.index, n.midi)
      }
    }
  }
  // A disagreement across different ornament alignments also vetoes a vote.
  for (const i of conflicts) votes.delete(i)
  return votes
}
