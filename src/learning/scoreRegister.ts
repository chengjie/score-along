import { performanceSteps } from './notation'
import type { Step } from './score'
import type { Part, Sheet } from './scoreFiles'

// Normalize only explicitly tagged C5 scores. A high note, the last selected
// instrument or the presence of harmonica fingerings is not evidence of C5 notation.
export function canLowerSteps(steps: ReadonlyArray<Pick<Step, 'midi' | 'chord' | 'grace'>>) {
  const safe = (midi: number) => Number.isInteger(midi) && midi >= 12 && midi <= 127
  return steps.every(
    (s) =>
      (s.midi === null || safe(s.midi)) &&
      (s.grace === undefined || safe(s.grace)) &&
      (!s.chord || s.chord.every(safe)),
  )
}

export function lowerPart(part: Part): Part {
  return {
    ...part,
    ...(part.tonicOctave === 5 && { tonicOctave: 4 }),
    steps: performanceSteps(part.steps, -12),
  }
}

export function normalizeSheet(sheet: Sheet): Sheet {
  if (
    sheet.tonicOctave !== 5 ||
    !canLowerSteps(sheet.steps) ||
    sheet.parts?.some((part) => !canLowerSteps(part.steps))
  )
    return sheet
  // All parts share the same reference. Preserve timing, ties, spelling,
  // annotations and IDs, including the timestamp used by linked drafts.
  return {
    ...sheet,
    tonicOctave: 4,
    steps: performanceSteps(sheet.steps, -12),
    ...(sheet.parts && { parts: sheet.parts.map(lowerPart) }),
  }
}
