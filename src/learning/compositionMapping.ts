import type { Melody } from './composition'
import type { Step } from './score'
import type { Sheet } from './scoreFiles'
import { remapSheet, type ScoreRevision } from './scoreRevision'

// The editor identifies whole notes, while practice uses rendered fragments.
// Stable local note numbers keep the two aligned across changes in bar length,
// insertion, undo and reopening a draft. They never enter the stored score.
type Layout = { steps: Step[]; origins: number[] }

export function stepIds(music: Melody, plan: Layout) {
  return plan.origins.map((i) => music.ids?.[i] ?? i)
}

export function trackNotes(before: Melody, after: Melody, allocate: () => number) {
  const a = before.notes
  const b = after.notes
  if (a.length === b.length) return before.ids
  // Insert/delete/phrase operations splice one contiguous run, retaining
  // the actual note objects on both sides of it. Repeated notes may be
  // identical pitches or even share a reference with an inserted copy.
  let left = 0
  while (left < Math.min(a.length, b.length) && a[left] === b[left]) left++
  let end = a.length
  let right = b.length
  while (end > left && right > left && a[end - 1] === b[right - 1]) {
    end--
    right--
  }
  const ids = before.ids ?? a.map((_, i) => i)
  return [...ids.slice(0, left), ...b.slice(left, right).map(allocate), ...ids.slice(end)]
}

function spans(ids: number[]) {
  const ranges = new Map<number, { first: number; last: number }>()
  for (const [i, id] of ids.entries()) {
    const span = ranges.get(id)
    if (span) span.last = i
    else ranges.set(id, { first: i, last: i })
  }
  return ranges
}

// Keep a selected continuation at its own onset when possible. If an
// original fragment splits again, include every new piece in the selection.
export function draftRevision(source: number[], music: Melody, plan: Layout): ScoreRevision {
  const ids = stepIds(music, plan)
  const from = spans(source)
  const to = spans(ids)
  const first: number[] = [],
    last: number[] = []
  let next = Math.max(0, ids.length - 1)
  for (let i = source.length - 1; i >= 0; --i) {
    const id = source[i]
    const a = from.get(id)!
    const b = to.get(id)
    if (b) next = Math.min(b.last, b.first + i - a.first)
    first[i] = next
    last[i] = b && i === a.last ? b.last : next
  }
  const origins = ids.map((id, i) => {
    const a = from.get(id)
    return a ? Math.min(a.last, a.first + i - to.get(id)!.first) : -1
  })
  return { steps: plan.steps, origins, first, last }
}

export function keepPractice(sheet: Sheet, basis: number[] | undefined, music: Melody, plan: Layout) {
  if (!sheet.marks.length && !sheet.breaths?.length && !Object.keys(sheet.locks ?? {}).length)
    return sheet
  if (!basis || basis.length !== sheet.steps.length) return
  const ids = new Set(stepIds(music, plan))
  // Never move an annotation onto an unrelated pitch after deleting its
  // anchor. Let the player save a separate edition instead.
  const lost = (i: number) => !ids.has(basis[i])
  if (
    sheet.marks.some((m) => lost(m.left) || lost(m.right)) ||
    sheet.breaths?.some(lost) ||
    Object.keys(sheet.locks ?? {}).some((i) => lost(Number(i)))
  )
    return
  return remapSheet(sheet, draftRevision(basis, music, plan))
}
