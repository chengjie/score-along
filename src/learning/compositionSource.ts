import { tr } from '../i18n'
import {
  checkMelody,
  compositionDrafts,
  compositionPlanner,
  newComposition,
  type Composition,
} from './composition'
import { draftRevision, stepIds } from './compositionMapping'
import { cutsGroup } from './compositionPhrases'
import { draftWidth, flatten, layout } from './editor'
import { keyFor } from './notation'
import { scoreTitle } from './repertoire'
import type { Step } from './score'
import type { Sheet } from './scoreFiles'
import { normalizeSheet } from './scoreRegister'
import { barAt } from './scoreSession'
import type { ScoreSpan } from './useScoreSelection'

function copyParts(sheet: Sheet) {
  // A sheet may be a reactive proxy. Copy its nested pitches as well.
  return sheet.parts?.map((part) => ({
    ...part,
    steps: part.steps.map((s) => ({
      ...s,
      chord: s.chord?.slice(),
      chordNames: s.chordNames?.slice(),
    })),
  }))
}

// A practice range is inclusive and may start in a held note. Only return
// complete measures, extending again if the added music crosses a boundary.
function wholeBars(steps: Step[], range: ScoreSpan) {
  const first = barAt(steps, range.left)
  const last = barAt(steps, range.right)
  if (!first || !last || range.left > range.right)
    throw Error(tr('compositionSource.selectionMissingSelectItAgainIn'))
  let { left } = first
  let { right } = last
  while (cutsGroup(steps, left)) left = barAt(steps, left - 1)!.left
  while (cutsGroup(steps, right + 1)) right = barAt(steps, right + 1)!.right
  return { left, right }
}

function problem(step: Step, reason: string): never {
  throw Error(tr('recorder.bar', { v0: step.bar }) + reason + tr('compositionSource.canTCopyAsWritten'))
}

// Only display translated titles for linked, unrenamed catalog entries.
export function compositionTitle(draft: Composition) {
  return scoreTitle({ id: draft.sheetId ?? draft.preview?.id ?? draft.id, name: draft.name })
}

function describeCopy(draft: Composition, sheet: Sheet, selection?: ScoreSpan) {
  const suffix = tr('compositionSource.arrangement').slice(0, 90)
  draft.name =
    scoreTitle(sheet)
      .replace(/\.(musicxml|mxl|xml|midi?)$/i, '')
      .slice(0, 90 - suffix.length) + suffix
  draft.category = '改编'
  if (!selection && sheet.introduction) draft.introduction = sheet.introduction
}

// Rebase before flattening so barline ties can merge even after an earlier
// pickup. Reject any loss of timing or notation rather than silently rounding.
export function compositionSource(sheet: Sheet, selection?: ScoreSpan) {
  sheet = normalizeSheet(sheet)
  const { steps, bpm } = sheet
  const { left, right } = wholeBars(steps, selection ?? { left: 0, right: steps.length - 1 })
  const first = steps[left]
  const beats = first.beats ?? 4
  const fifths = first.fifths ?? 0
  const root = 60 + ((120 + fifths * 7) % 12)
  if (!Number.isInteger(bpm) || bpm < 30 || bpm > 200)
    throw Error(tr('compositionSource.originalTempoMustBeAWhole'))
  if (first.unit !== 1 || ![2, 3, 4, 5, 6].includes(beats))
    problem(
      first,
      tr('compositionSource.uses') +
        tr('describeRhythm.meter', { meter: beats + '/' + 4 / first.unit }),
    )
  if (keyFor(root) !== fifths) problem(first, tr('compositionSource.usesAKeySignatureTheEditor'))
  const part = steps.slice(left, right + 1).map((s, i) => {
    if (s.unit !== 1 || (s.beats ?? 4) !== beats) problem(s, tr('compositionSource.meterChange'))
    if ((s.fifths ?? 0) !== fifths) problem(s, tr('compositionSource.keyChange'))
    if (
      !Number.isFinite(s.length) ||
      s.length <= 0 ||
      Math.abs(Math.round(s.length * 960) / 960 - s.length) > 1e-7
    )
      problem(s, tr('compositionSource.hasADurationThatCanT'))
    const next = steps[left + i + 1]
    if (next?.offset === 0 && Math.abs(s.offset + s.length - beats) > 1e-7)
      problem(
        s,
        left + i === barAt(steps, 0)?.right
          ? tr('compositionSource.isAPickupOrIncompleteBar')
          : tr('compositionSource.hasABeatCountInconsistentWith'),
      )
    return {
      ...s,
      start: s.start - first.start,
      chord: s.chord?.slice(),
      chordNames: s.chordNames?.slice(),
    }
  })
  const notes = flatten(part).map((n) => ({ ...n, length: Math.round(n.length * 960) / 960 }))
  const copy = layout(notes, beats, 0, fifths)
  for (const [i, s] of part.entries()) {
    const n = copy[i]
    if (
      !n ||
      Math.abs(s.start - n.start) > 1e-7 ||
      Math.abs(s.length - n.length) > 1e-7 ||
      Math.abs(s.offset - n.offset) > 1e-7 ||
      // MusicXML uses 1 for ordinary notes. The editor omits the ratio.
      (s.tuplet ?? 1) !== (n.tuplet ?? 1) ||
      s.midi !== n.midi ||
      (s.midi !== null && s.name !== n.name) ||
      JSON.stringify(s.chord ?? []) !== JSON.stringify(n.chord ?? []) ||
      (s.chordNames?.length && JSON.stringify(s.chordNames) !== JSON.stringify(n.chordNames)) ||
      s.slur !== n.slur ||
      s.tieIn !== n.tieIn ||
      s.tieOut !== n.tieOut ||
      s.harmony !== n.harmony ||
      s.fingering !== n.fingering
    )
      problem(s, tr('compositionSource.usesUnsupportedRhythmsOrMarkings'))
  }
  if (copy.length !== part.length)
    problem(steps[right], tr('compositionSource.hasNotesSpanningAnIncompleteBar'))
  const draft = newComposition()
  describeCopy(draft, sheet, selection)
  draft.music = {
    ...draft.music,
    notes,
    beats,
    bpm,
    root,
    tonicOctave: sheet.tonicOctave ?? 4,
    cursor: notes.length,
  }
  if (!selection && sheet.parts) draft.music.parts = copyParts(sheet)
  if (!selection && steps.some((s, i) => s.bar !== copy[i].bar))
    draft.music.labels = steps.filter((s) => s.offset === 0).map((s) => s.bar)
  checkMelody(draft.music)
  return { draft, left, right }
}

// Keep one editable event per measured step. The original grid preserves
// timing, spelling, and every marking during a pitch or duration correction.
function measured(sheet: Sheet): Composition {
  const d = newComposition()
  const grid = sheet.steps.map((s) => ({
    ...s,
    chord: s.chord?.slice(),
    chordNames: s.chordNames?.slice(),
  }))
  const notes = grid.map((s) => flatten([s])[0])
  d.music = {
    ...d.music,
    grid,
    notes,
    bpm: sheet.bpm,
    beats: draftWidth(grid[0]),
    root: 60 + ((120 + (grid[0].fifths ?? 0) * 7) % 12),
    parts: copyParts(sheet),
    tonicOctave: sheet.tonicOctave ?? 4,
    selected: true,
  }
  checkMelody(d.music)
  return d
}

// Start editable copies in the normal composer whenever its grid round-trips.
// Otherwise keep the measured source, including pickups and internal changes
// of meter or key. Only rebase time for an excerpt, never its beat positions.
export function copyComposition(sheet: Sheet, selection?: ScoreSpan) {
  sheet = normalizeSheet(sheet)
  const { steps } = sheet
  const { left, right } = wholeBars(steps, selection ?? { left: 0, right: steps.length - 1 })
  try {
    return compositionSource(sheet, selection)
  } catch {
    const draft = measured(
      selection
        ? {
            ...sheet,
            parts: undefined,
            steps: steps
              .slice(left, right + 1)
              .map((s) => ({ ...s, start: s.start - steps[left].start })),
          }
        : sheet,
    )
    describeCopy(draft, sheet, selection)
    return { draft, left, right }
  }
}

// Reopen only the draft for this exact library revision. A later revision
// starts under a fresh draft ID, even if the sheet itself has a v1 draft ID.
export function editComposition(sheet: Sheet, stored = true, position?: number): Composition {
  sheet = normalizeSheet(sheet)
  const previous = compositionDrafts().find(
    (d) =>
      (stored
        ? (d.sheetId ?? d.id) === sheet.id && d.savedAt === sheet.time
        : d.savedAt === undefined && d.preview?.id === sheet.id && d.preview.time === sheet.time) &&
      d.category === sheet.category &&
      (d.music.tonicOctave ?? 4) === (sheet.tonicOctave ?? 4),
  )
  let draft: Composition
  const prepare = compositionPlanner()
  if (previous) {
    if (previous.music.parts === undefined && sheet.parts) {
      previous.music.parts = copyParts(sheet)
      checkMelody(previous.music)
    }
    draft = previous
    // Older linked drafts lack local note IDs. Recover them only when every
    // rendered pitch and beat still agrees with the matching library edition.
    if (
      !draft.basis &&
      (position !== undefined || sheet.marks.length || sheet.breaths?.length || sheet.locks)
    ) {
      const plan = prepare(draft.music)
      if (
        plan.steps.length === sheet.steps.length &&
        plan.steps.every((s, i) => {
          const before = sheet.steps[i]
          return (
            s.midi === before.midi &&
            Math.abs(s.start - before.start) < 1e-7 &&
            Math.abs(s.length - before.length) < 1e-7
          )
        })
      )
        draft.basis = stepIds(draft.music, plan)
    }
  } else {
    draft = copyComposition(sheet).draft
    draft.name = sheet.name
    draft.category = sheet.category
    if (stored) {
      draft.sheetId = sheet.id
      draft.savedAt = sheet.time
      draft.clean = true
    } else draft.preview = { id: sheet.id, time: sheet.time }
    draft.basis = stepIds(draft.music, prepare(draft.music))
  }
  if (stored && draft.originalIntroduction === undefined) {
    if (sheet.introduction) draft.introduction = sheet.introduction
    else delete draft.introduction
  }
  if (position !== undefined && draft.music.notes.length) {
    const plan = prepare(draft.music)
    const at = draft.basis ? draftRevision(draft.basis, draft.music, plan).first[position] : position
    const cursor = plan.origins[at] ?? 0
    draft.music = { ...draft.music, cursor, selected: true, gap: 0, end: undefined }
  }
  return draft
}
