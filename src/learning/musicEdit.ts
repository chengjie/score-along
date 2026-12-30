import type { Edit, Melody, Note } from './musicTypes'
import { reviewPhrases, reviewRisk, type ReviewPhrase } from './vocalReview'
import { validCorrection } from './vocalImport'

const maxHistory = 100
const empty = { midi: 0, start: 0, end: 0 }

export function selectNote(m: Melody, index: number, cursor?: number): Melody {
  const at = Math.max(0, Math.min(m.notes.length - 1, index))
  const draft = { ...(m.notes[at] || empty) }
  const position = cursor ?? draft.start
  const highOnly = m.highOnly && m.notes.some((n) => reviewRisk(n) === 'high')
  // Preserve a deliberate A-B selection while navigating inside it.
  const loop = m.loop && position >= m.loop[0] && position < m.loop[1] ? m.loop : undefined
  return { ...m, index: at, draft, position, loop, highOnly }
}

function swap(m: Melody, first: number, count: number, replacement: Note[]) {
  const notes = m.notes.slice()
  const removed = notes.splice(first, count, ...replacement)
  const inverse: Edit = {
    index: m.index,
    first,
    removed,
    count: replacement.length,
    highOnly: m.highOnly,
  }
  return { notes, inverse }
}

// Always replace the array, because the other mode and the last persisted
// snapshot can share unchanged notes with this one. One gesture = one edit.
export function replaceNotes(
  m: Melody,
  first: number,
  count: number,
  replacement: Note[],
  selected = m.index,
) {
  const { notes, inverse } = swap(m, first, count, replacement)
  const undo = [...m.undo.slice(1 - maxHistory), inverse]
  return selectNote(
    {
      ...m,
      notes,
      baseline: m.baseline ?? m.notes,
      undo,
      redo: [],
      beforeReview: m.undo.length >= maxHistory ? undefined : m.beforeReview,
    },
    selected,
  )
}

export function stepHistory(m: Melody, redo = false) {
  const updates = redo ? m.redo : m.undo
  const last = updates?.at(-1)
  if (!last || !updates) return m
  const { notes, inverse } = swap(m, last.first, last.count, last.removed)
  const rest = updates.slice(0, -1)
  const undo = redo ? [...m.undo, inverse] : rest
  const forward = redo ? rest : [...(m.redo ?? []), inverse]
  return selectNote({ ...m, notes, undo, redo: forward, highOnly: last.highOnly }, last.index)
}

export function orderedPhrases(m: Melody) {
  const groups = reviewPhrases(m.notes, m.highOnly)
  return m.timeOrder ? groups.sort((a, b) => a.first - b.first) : groups
}

export function pendingIndex(m: Melody, dir: 1 | -1) {
  const groups = orderedPhrases(m)
  const indices = groups.flatMap((p) => p.pending)
  if (!indices.length) return
  const at = indices.indexOf(m.index)
  if (at !== -1) return indices[(at + dir + indices.length) % indices.length]
  return dir === 1
    ? (indices.find((i) => i > m.index) ?? indices[0])
    : (indices.findLast((i) => i < m.index) ?? indices.at(-1))
}

export function confirmNext(m: Melody) {
  const n = m.notes[m.index]
  if (!n || reviewRisk(n) === 'pass' || (m.highOnly && reviewRisk(n) !== 'high')) return m
  const group = orderedPhrases(m).find((p) => p.pending.includes(m.index))
  // Decide the next stop *before* removing this flag. Otherwise confirming
  // the last high risk note can move the entire phrase to another section.
  const next =
    group?.pending.find((i) => i > m.index) ??
    group?.pending.find((i) => i !== m.index) ??
    pendingIndex(m, 1)
  const edited = replaceNotes(m, m.index, 1, [{ ...n, reviewed: true }])
  return selectNote(edited, next === m.index ? (pendingIndex(edited, 1) ?? m.index) : (next ?? m.index))
}

// A sentence shortcut only confirms ordinary warnings. Filtered or
// high-risk notes still need an explicit per-note decision.
export function confirmOrdinary(m: Melody, p: ReviewPhrase) {
  const ordinary = new Set(p.pending.filter((i) => reviewRisk(m.notes[i]) === 'check'))
  if (!ordinary.size || m.highOnly) return m
  const next = m.notes
    .slice(p.first, p.last + 1)
    .map((n, i) => (ordinary.has(p.first + i) ? { ...n, reviewed: true } : n))
  const updated = replaceNotes(m, p.first, next.length, next)
  const high = p.pending.find((i) => reviewRisk(updated.notes[i]) === 'high')
  return selectNote(updated, high ?? pendingIndex(updated, 1) ?? m.index)
}

export function splitNote(m: Melody, position: number) {
  const n = m.notes[m.index]
  if (!n || n.end - n.start < 0.04 || m.notes.length >= 5000) return m
  const cut = position >= n.start + 0.02 && position <= n.end - 0.02 ? position : (n.start + n.end) / 2
  // A timing-only operation does not resolve a conflicting pitch.
  return replaceNotes(
    m,
    m.index,
    1,
    [
      { ...n, end: cut },
      { ...n, start: cut },
    ],
    m.index + 1,
  )
}

export function mergeNote(m: Melody) {
  const a = m.notes[m.index],
    b = m.notes[m.index + 1]
  if (!a || !b) return m
  const severity = { pass: 0, check: 1, high: 2 }
  const riskier = severity[reviewRisk(a)] >= severity[reviewRisk(b)] ? a : b
  return replaceNotes(m, m.index, 2, [{ ...riskier, start: a.start, end: b.end, midi: a.midi }])
}

export function originalAt(m: Melody, duration: number) {
  const note = m.notes[m.index]
  if (!note || !m.baseline) return
  const candidates = m.baseline.filter((n) => n.start < note.end && n.end > note.start)
  if (candidates.length === 1 && validCorrection(m.notes, m.index, candidates[0], duration))
    return candidates[0]
}

export type DragPart = 'start' | 'end' | 'pitch'
export function draggedNote(notes: Note[], i: number, part: DragPart, delta: number, duration: number) {
  const note = { ...notes[i] }
  const bounds = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
  if (part === 'pitch') note.midi = bounds(note.midi + Math.round(delta), 0, 127)
  else if (part === 'start')
    note.start = bounds(
      Math.round((note.start + delta) * 1000) / 1000,
      notes[i - 1]?.end ?? 0,
      note.end - 0.02,
    )
  else
    note.end = bounds(
      Math.round((note.end + delta) * 1000) / 1000,
      note.start + 0.02,
      notes[i + 1]?.start ?? duration,
    )
  return validCorrection(notes, i, note, duration) ? note : notes[i]
}

export function musicTime(seconds: number) {
  const sec = Math.max(0, Math.floor(seconds))
  return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0')
}
