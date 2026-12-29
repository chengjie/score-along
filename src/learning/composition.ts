import { tr } from '../i18n'
import { draftWidth, flatten, layout, type Draft } from './editor'
import { keyFor, performanceName, performanceSteps } from './notation'
import { keepPractice } from './compositionMapping'
import { trimSlur, type Step } from './score'
import { reviseScore, type ScoreChange } from './scoreRevision'
import { canLowerSteps, lowerPart, normalizeSheet } from './scoreRegister'
import { validIntroduction, withIntroduction, type Part, type Sheet } from './scoreFiles'
import type { ScoreInstrument } from './scoreGuide'
import type { Tuning } from './instruments'
import type { PracticeSound } from '../tones'
import { validFinger, validHarmony } from './scoreMarks'

export type Note = Draft
export type InstrumentStart = {
  instrument: PracticeSound
  tuning: Tuning
  slide: boolean
  stringNo: number
  base?: number
  candidate?: number
}
export type CompositionStart = {
  fresh: boolean
  source?: Composition
  resumeId?: string
  start?: InstrumentStart
  initialMode?: 'scan' | 'numbers'
}
export type Melody = {
  notes: Note[]
  // Retain the measured source only for grids the regular composer cannot
  // recreate exactly (pickup, changing key, irregular meter or off-grid time).
  grid?: Step[]
  labels?: string[]
  ids?: number[]
  tonicOctave?: 4 | 5
  parts?: Part[]
  beats: number
  root: number
  bpm: number
  // A selection replaces one whole note. A caret inserts before this index.
  cursor: number
  selected: boolean
  // A range (including a one-note bar) ends on this inclusive draft index.
  end?: number
  gap: number
}
export type Composition = {
  id: string
  name: string
  category: string
  introduction?: string
  // Present only while editing a linked introduction. Empty means it was automatic.
  originalIntroduction?: string
  modified: number
  savedAt?: number
  clean?: boolean
  // One local whole-note ID per rendered step of the saved edition.
  basis?: number[]
  // v1 compositions use their draft ID as the sheet ID. A draft opened
  // from the library gets a separate key so older edits stay recoverable.
  sheetId?: string
  // A temporary practice preview can be revisited before the first save.
  // Never use its ID as a destination for a library write.
  preview?: { id: string; time: number }
  raw?: string
  rawOctave?: number
  legacy?: true
  instrument?: PracticeSound
  tuning?: Tuning
  practice?: ScoreInstrument
  music: Melody
}
export function newComposition(): Composition {
  return {
    id: 'composition-' + crypto.randomUUID(),
    name: tr('compositionFiles.myPracticeScore'),
    category: '原创',
    modified: 0,
    music: { notes: [], beats: 4, root: 60, bpm: 80, cursor: 0, selected: false, gap: 0 },
  }
}

// The short-lived C5 format stored the instrumental pitches. Work on a copy
// until a normal edit is saved. Keep draft events intact rather than merging
// ties or reflowing the selection through a rendered sheet.
export function normalizeComposition(draft: Composition): Composition {
  const { music } = draft
  if (
    music.tonicOctave !== 5 ||
    !canLowerSteps(music.notes) ||
    (music.grid && !canLowerSteps(music.grid)) ||
    music.parts?.some((p) => !canLowerSteps(p.steps))
  )
    return draft
  const notes = music.notes.map((n) => ({
    ...n,
    midi: n.midi === null ? null : n.midi - 12,
    spelling: n.spelling && performanceName(n.spelling, -12),
    chord: n.chord?.map((m) => m - 12),
    chordNames: n.chordNames?.map((name) => performanceName(name, -12)),
    grace: n.grace === undefined ? undefined : n.grace - 12,
  }))
  const result: Composition = {
    ...draft,
    music: {
      ...music,
      tonicOctave: 4,
      notes,
      parts: music.parts?.map(lowerPart),
      ...(music.grid && { grid: performanceSteps(music.grid, -12) }),
    },
  }
  // A fragment typed before switching to harmonica may already use C4.
  // An older editor's explicit transposition is independent of the instrument.
  if (!draft.legacy && draft.rawOctave === 1) delete result.rawOctave
  return result
}

function labelBars(steps: Step[], labels?: string[]) {
  if (labels) for (const s of steps) s.bar = labels[Number(s.bar) - 1] ?? s.bar
  return steps
}

type LayoutInput = Pick<Melody, 'notes' | 'beats' | 'root' | 'grid' | 'labels'>

// Bar lines split even rests. Keep a bidirectional mapping so editing the
// second fragment still operates on the complete event in the draft.
export function compositionLayout({ notes, beats, root, grid, labels }: LayoutInput) {
  if (grid) {
    if (grid.length !== notes.length) throw Error(tr('composition.thisScoreMustKeepItsOriginal'))
    const changes = new Map<number, ScoreChange>()
    for (const [i, n] of notes.entries()) {
      if (n.midi !== grid[i].midi || n.length !== grid[i].length)
        changes.set(i, { midi: n.midi, length: n.length })
    }
    const { steps, origins, first } = reviseScore(grid, changes)
    first.push(steps.length)
    return { steps, first, origins }
  }
  const steps = labelBars(layout(notes, beats, 0, keyFor(root)), labels)
  // Older hand-entered notes and rests use chord: []. The archive expects
  // chordNames only when the corresponding chord is actually present.
  for (const step of steps) if (!step.chord && step.chordNames) delete step.chordNames
  const first: number[] = []
  const origins: number[] = []
  let index = 0
  for (const [i, note] of notes.entries()) {
    first.push(index)
    const end = Math.round(steps[index].start * 960) + Math.round(note.length * 960)
    while (index < steps.length && Math.round(steps[index].start * 960) < end) {
      origins.push(i)
      index++
    }
  }
  first.push(steps.length)
  return { steps, first, origins }
}

// Editor snapshots replace changed arrays. Reuse the latest successful
// layout across validation, practice mapping and rendering, without keeping
// an entire history of engraved steps or additional parts alive.
export function compositionPlanner() {
  let last: (LayoutInput & { plan: ReturnType<typeof compositionLayout> }) | undefined
  return (music: LayoutInput) => {
    const { notes, beats, root, grid, labels } = music
    if (
      !last ||
      last.notes !== notes ||
      last.beats !== beats ||
      last.root !== root ||
      last.grid !== grid ||
      last.labels !== labels
    )
      last = { notes, beats, root, grid, labels, plan: compositionLayout(music) }
    return last.plan
  }
}

export function writeNote(m: Melody, note: Note): Melody {
  if (m.end !== undefined) return m
  const notes = m.notes.slice()
  if (m.selected) {
    const old = notes[m.cursor]
    note = { ...old, ...note }
    if (note.midi !== old.midi) {
      const pitch = (before: Note): Note => {
        const result = { ...before, midi: note.midi }
        delete result.spelling
        delete result.fingering
        if (note.midi === null) {
          delete result.tieIn
          delete result.grace
          delete result.ornament
        }
        if (result.tieMarks)
          result.tieMarks = result.tieMarks.map(({ tick, harmony }) => ({ tick, harmony }))
        return result
      }
      // A written tie can also link separate events within the same bar.
      // Change the whole chain's pitch but only the selected event's length.
      let left = m.cursor,
        right = m.cursor
      const source = m.grid ?? m.notes
      while (left && source[left].tieIn) left--
      while (source[right + 1]?.tieIn) right++
      notes[m.cursor] = note
      for (let i = left; i <= right; i++) {
        const n = pitch(notes[i])
        if (note.midi === null && n.slur) {
          const prev = notes[i - 1],
            next = notes[i + 1]
          const marks = trimSlur(prev?.slur, n.slur, next?.slur)
          if (prev && prev.slur !== marks.left) notes[i - 1] = { ...prev, slur: marks.left }
          if (next && next.slur !== marks.right) notes[i + 1] = { ...next, slur: marks.right }
          delete n.slur
        }
        notes[i] = n
      }
      note = notes[m.cursor]
    }
  }
  const added: Note[] = m.gap ? [{ midi: null, length: m.gap }, note] : [note]
  notes.splice(m.cursor, m.selected ? 1 : 0, ...added)
  return { ...m, notes, gap: 0, cursor: m.selected ? m.cursor : m.cursor + added.length }
}

export function eraseNote(m: Melody): Melody {
  if (m.end !== undefined) return m
  const index = m.selected ? m.cursor : m.cursor - 1
  if (index < 0 || m.gap) return { ...m, gap: 0 }
  const notes = m.notes.slice()
  notes.splice(index, 1)
  return { ...m, notes, cursor: index, selected: false, gap: 0 }
}

const draftPrefix = 'studio.composition.v1.'
export const dismissedEditorDraft = 'studio.editor.draft.dismissed'
const validMidi = (n: number) => Number.isInteger(n) && n >= 0 && n <= 127
const validTicks = (n: number) => Number.isFinite(n) && Math.abs(n * 960 - Math.round(n * 960)) < 1e-6
function validNote(n: Note, part = false) {
  return (
    (part ? Number.isFinite(n.length) : validTicks(n.length)) &&
    n.length > 0 &&
    n.length <= 256 &&
    (n.midi === null || validMidi(n.midi)) &&
    (n.chord === undefined ||
      (Array.isArray(n.chord) &&
        (n.midi !== null || !n.chord.length) &&
        n.chord.length < 12 &&
        n.chord.every(validMidi))) &&
    (n.chordNames === undefined ||
      (Array.isArray(n.chordNames) &&
        n.chordNames.length === (n.chord?.length ?? 0) &&
        n.chordNames.every((s) => typeof s === 'string'))) &&
    (n.grace === undefined || validMidi(n.grace)) &&
    (n.tempo === undefined || Number.isFinite(n.tempo)) &&
    (n.tuplet === undefined ||
      n.tuplet === 3 ||
      (part && Number.isInteger(n.tuplet) && n.tuplet > 0)) &&
    (n.clef === undefined || ['treble', 'bass', 'alto', 'tenor'].includes(n.clef)) &&
    (n.harmony === undefined || validHarmony(n.harmony)) &&
    (n.fingering === undefined || validFinger(n.fingering)) &&
    (n.tieIn === undefined || typeof n.tieIn === 'boolean') &&
    [n.lyric, n.dynamic, n.expression, n.ornament, n.spelling, n.slur].every(
      (s) => s === undefined || typeof s === 'string',
    ) &&
    (n.tieMarks === undefined ||
      (Array.isArray(n.tieMarks) &&
        n.tieMarks.every(
          (mark, i, marks) =>
            Number.isInteger(mark.tick) &&
            mark.tick > (marks[i - 1]?.tick ?? 0) &&
            mark.tick < Math.round(n.length * 960) &&
            (mark.harmony === undefined || validHarmony(mark.harmony)) &&
            (mark.fingering === undefined || validFinger(mark.fingering)),
        )))
  )
}
// Extra parts keep their own meter, timing and tempo, independent of the
// editable melody's grid. Validate them without reflowing their notes.
function validPart(p: Part) {
  return (
    typeof p.name === 'string' &&
    Number.isFinite(p.bpm) &&
    p.bpm >= 30 &&
    p.bpm <= 200 &&
    Array.isArray(p.steps) &&
    p.steps.length > 0 &&
    p.steps.length <= 5000 &&
    p.steps.every(
      (s) =>
        validNote(s, true) &&
        typeof s.bar === 'string' &&
        typeof s.name === 'string' &&
        Number.isFinite(s.start) &&
        s.start >= 0 &&
        Number.isFinite(s.offset) &&
        Number.isFinite(s.unit) &&
        s.unit > 0,
    )
  )
}
// Cursor changes are persisted just like edits, but need no note validation.
export function validPosition({ notes, cursor, selected, gap, end, grid }: Melody) {
  return (
    Number.isInteger(cursor) &&
    cursor >= 0 &&
    cursor <= notes.length &&
    typeof selected === 'boolean' &&
    (!selected || cursor < notes.length) &&
    (end === undefined || (selected && Number.isInteger(end) && end >= cursor && end < notes.length)) &&
    validTicks(gap) &&
    gap >= 0 &&
    gap <= 256 &&
    (!gap || (!grid && cursor === notes.length))
  )
}
export function checkMelody(music: Melody) {
  const { notes, beats, bpm, root, parts, grid, ids, labels } = music
  if (
    (music.tonicOctave !== undefined && music.tonicOctave !== 4 && music.tonicOctave !== 5) ||
    !Number.isInteger(root) ||
    root < 60 ||
    root > 71 ||
    !(grid ? Number.isFinite(bpm) : Number.isInteger(bpm)) ||
    bpm < 30 ||
    bpm > 200 ||
    ![2, 3, 4, 5, 6].includes(beats) ||
    !Array.isArray(notes) ||
    notes.length > 5000 ||
    !validPosition(music) ||
    (labels !== undefined &&
      (!Array.isArray(labels) ||
        labels.length > 5000 ||
        !labels.every((s) => typeof s === 'string'))) ||
    (ids !== undefined &&
      (!validIds(ids) || ids.length !== notes.length || new Set(ids).size !== ids.length)) ||
    (grid !== undefined &&
      (!validPart({ name: '', steps: grid, bpm }) || grid.length !== notes.length)) ||
    !notes.every((n) => validNote(n, !!grid))
  )
    throw Error(tr('composition.checkPitchDurationTimeSignatureAnd'))
  if (parts !== undefined && (!Array.isArray(parts) || parts.length >= 16 || !parts.every(validPart)))
    throw Error(tr('composition.checkTheExtraParts'))
}
function validIds(ids: number[]) {
  return (
    Array.isArray(ids) && ids.length <= 5000 && ids.every((id) => Number.isSafeInteger(id) && id >= 0)
  )
}
export function readCompositionDraft(id: string, prepare = compositionLayout): Composition | undefined {
  try {
    const d: Composition = JSON.parse(localStorage.getItem(draftPrefix + id) ?? 'null')
    if (
      !d ||
      id !== d.id ||
      !/^composition-[\da-f-]{36}$/.test(d.id) ||
      typeof d.name !== 'string' ||
      typeof d.category !== 'string' ||
      !validIntroduction(d.introduction) ||
      (d.originalIntroduction !== undefined &&
        (d.savedAt === undefined ||
          d.introduction === undefined ||
          d.clean ||
          !validIntroduction(d.originalIntroduction))) ||
      !Number.isSafeInteger(d.modified) ||
      (d.clean !== undefined && typeof d.clean !== 'boolean') ||
      (d.basis !== undefined && !validIds(d.basis)) ||
      (d.preview !== undefined &&
        (typeof d.preview.id !== 'string' || !d.preview.id || !Number.isSafeInteger(d.preview.time))) ||
      (d.savedAt !== undefined && !Number.isSafeInteger(d.savedAt)) ||
      (d.sheetId !== undefined &&
        (typeof d.sheetId !== 'string' || !d.sheetId || d.savedAt === undefined)) ||
      (d.raw !== undefined && typeof d.raw !== 'string') ||
      (d.rawOctave !== undefined && (!Number.isInteger(d.rawOctave) || Math.abs(d.rawOctave) > 2)) ||
      (d.legacy !== undefined && d.legacy !== true) ||
      (d.instrument !== undefined && !['piano', 'guitar', 'harmonica'].includes(d.instrument)) ||
      (d.practice !== undefined && !['piano', 'guitar', 'harmonica', 'voice'].includes(d.practice)) ||
      (d.tuning !== undefined && !['standard', 'dropD', 'openG'].includes(d.tuning))
    )
      return
    checkMelody(d.music)
    const normalized = normalizeComposition(d)
    prepare(normalized.music)
    return normalized
  } catch {
    // Isolate a damaged draft. Other drafts and the legacy editor stay readable.
  }
}
export function compositionDrafts() {
  return Object.keys(localStorage)
    .filter((k) => k.startsWith(draftPrefix))
    .map((key) => readCompositionDraft(key.slice(draftPrefix.length)))
    .filter((d): d is Composition => !!d)
    .sort((a, b) => b.modified - a.modified)
}
export function storeComposition(draft: Composition) {
  localStorage.setItem(draftPrefix + draft.id, JSON.stringify(draft))
}
export function deleteComposition(id: string, expected?: Composition) {
  const current = readCompositionDraft(id)
  if (expected && (!current || JSON.stringify(current) !== JSON.stringify(expected))) return false
  // Keep the original editor record intact even when its imported copy
  // is explicitly deleted. Do not recreate it on every subsequent launch.
  if (current?.legacy) localStorage.setItem(dismissedEditorDraft, '1')
  localStorage.removeItem(draftPrefix + id)
  return true
}

export class CompositionConflict extends Error {
  constructor(message = tr('composition.theSavedVersionChangedSaveA')) {
    super(message)
  }
}

export function compositionSheet(draft: Composition, source?: Sheet): Sheet {
  draft = normalizeComposition(draft)
  const existing = source?.kind === 'sheet' ? normalizeSheet(source) : source
  const id = draft.sheetId ?? draft.id
  const tonicOctave = draft.music.tonicOctave ?? 4
  const plan = compositionLayout(draft.music)
  const { steps } = plan
  if (!steps.some((s) => s.midi !== null)) throw Error(tr('composition.enterAMelodyNoteFirst'))
  if (
    draft.savedAt !== existing?.time ||
    (existing &&
      (existing.kind !== 'sheet' || existing.id !== id || (existing.tonicOctave ?? 4) !== tonicOctave))
  ) {
    throw new CompositionConflict()
  }
  // Library edits don't change the edition timestamp. Only a deliberate
  // change in this draft may replace the current text, including clearing it.
  const { originalIntroduction } = draft
  const introduction =
    existing && originalIntroduction === undefined ? existing.introduction : draft.introduction
  if (
    existing &&
    originalIntroduction !== undefined &&
    originalIntroduction !== (existing.introduction ?? '') &&
    (introduction ?? '') !== (existing.introduction ?? '')
  )
    throw new CompositionConflict(tr('composition.theSavedDescriptionChangedSaveA'))
  // Imported scores may omit defaults, use named bars, or include ordinary
  // tuplet ratios of 1. A metadata-only save must keep their original steps.
  const written = JSON.stringify(steps)
  const same =
    existing &&
    (written === JSON.stringify(existing.steps) ||
      (!draft.music.grid &&
        written ===
          JSON.stringify(
            labelBars(
              layout(
                flatten(existing.steps),
                draftWidth(existing.steps[0]),
                0,
                existing.steps[0]?.fifths,
              ),
              draft.music.labels,
            ),
          )))
  const metadata = existing && !same ? keepPractice(existing, draft.basis, draft.music, plan) : existing
  if (existing && !metadata)
    throw new CompositionConflict(tr('composition.existingBookmarksOrPracticeMarksCan'))
  const { name, category } = draft
  const { bpm, parts } = draft.music
  const sameParts =
    parts === undefined || JSON.stringify(parts) === JSON.stringify(existing?.parts ?? [])
  if (
    same &&
    sameParts &&
    name === existing.name &&
    category === existing.category &&
    bpm === existing.bpm
  )
    return withIntroduction(existing, introduction)
  const result: Sheet = {
    star: false,
    marks: [],
    ...(existing ? {} : { tonicOctave }),
    ...metadata,
    kind: 'sheet',
    id,
    name,
    category,
    steps: same ? existing.steps : steps,
    ...(parts === undefined ? {} : { parts }),
    bpm,
    time: Math.max(Date.now(), (existing?.time ?? 0) + 1),
  }
  return withIntroduction(result, introduction)
}
