import { tr } from '../i18n'
import { computed, ref, shallowRef } from 'vue'
import {
  CompositionConflict,
  checkMelody,
  compositionDrafts,
  compositionPlanner,
  compositionSheet,
  deleteComposition,
  newComposition,
  normalizeComposition,
  readCompositionDraft,
  storeComposition,
  validPosition,
  type Composition,
  type Melody,
  type InstrumentStart,
} from './composition'
import { importEditorDraft } from './compositionLegacy'
import { getItem, listPracticeReviews, putSheetIfCurrent } from './shelf'
import { scoreVersion } from './practiceReview'
import { validIntroduction, type Sheet } from './scoreFiles'
import { normalizeSheet } from './scoreRegister'
import { draftRevision, stepIds, trackNotes } from './compositionMapping'
import type { ScoreRevision } from './scoreRevision'
import type { ScoreInstrument } from './scoreGuide'

type HistoryEntry = {
  music: Melody
  numbers?: { revision: number; raw?: string; rawOctave?: number }
}

export class ReviewWarning extends Error {
  constructor() {
    super(tr('useComposition.theScoreHasChangedPreviousResults'))
  }
}

export function useComposition(
  fresh: boolean,
  source?: Composition,
  resumeId?: string,
  start?: InstrumentStart,
) {
  const draft = shallowRef<Composition>(newComposition())
  // Edits replace immutable snapshots. Keep the last successful one even if
  // localStorage becomes unreadable as well as unwritable.
  let lastStored: Composition | undefined
  const failed = ref(false)
  const message = ref('')
  const legacyWarning = ref(importEditorDraft())
  const saving = ref(false)
  const past = shallowRef<HistoryEntry[]>([])
  const future = shallowRef<HistoryEntry[]>([])
  let textRevision = 0
  const music = computed(() => draft.value.music)
  const notes = computed(() => music.value.notes)
  const root = computed(() => music.value.root)
  const canSave = computed(() => notes.value.some((n) => n.midi !== null))
  // Only an old draft that cannot safely move below MIDI 12 still uses 5.
  const tonicOctave = computed(() => music.value.tonicOctave ?? 4)
  const inputRoot = computed(() => root.value + 12 * (tonicOctave.value - 4))
  // A pending fragment keeps the register in which it was typed. Old v1
  // drafts without an octave offset used C4 even on harmonica.
  const rawRoot = computed(() =>
    draft.value.raw ? root.value + 12 * (draft.value.rawOctave ?? 0) : inputRoot.value,
  )
  const fixed = computed(() => !!music.value.grid)
  const prepare = compositionPlanner()
  const plan = computed(() => prepare(music.value))
  const revision = shallowRef<ScoreRevision>()
  let entry: number[] | undefined
  let nextId = 0
  let published: Composition | undefined
  function begin(d: Composition) {
    revision.value = undefined
    entry = d.basis ?? stepIds(d.music, prepare(d.music))
    nextId = Math.max(...entry, ...(d.music.ids ?? []), d.music.notes.length - 1) + 1
    published = d.clean ? d : undefined
  }
  // Cursor, instrument and playback choices do not create pending edits.
  function changed(d: Composition) {
    const m = d.music
    const saved = published?.music
    const clean = !!(
      published &&
      saved &&
      !d.raw &&
      d.originalIntroduction === undefined &&
      d.name === published.name &&
      d.category === published.category &&
      m.notes === saved.notes &&
      m.parts === saved.parts &&
      m.root === saved.root &&
      m.beats === saved.beats &&
      m.bpm === saved.bpm
    )
    return { ...d, clean }
  }
  function listDrafts() {
    try {
      return compositionDrafts()
    } catch {
      message.value = tr('useComposition.couldnTReadLocalDrafts')
      return []
    }
  }
  if (source) {
    open(source)
  } else if (!fresh) {
    const previous = resumeId ? readCompositionDraft(resumeId, prepare) : listDrafts()[0]
    if (previous) {
      draft.value = lastStored = previous
      begin(previous)
    } else if (resumeId) message.value = tr('useComposition.localDraftRemovedYouCanStart')
  }
  function configure(patch: Pick<Composition, 'instrument' | 'tuning'>) {
    if (saving.value) return
    draft.value = { ...draft.value, ...patch }
    if (draft.value.modified) persist()
  }
  if (start) configure({ instrument: start.instrument, tuning: start.tuning })

  function persist() {
    const next = { ...draft.value, modified: Date.now() }
    draft.value = next
    try {
      storeComposition(next)
      lastStored = next
      if (failed.value) message.value = tr('composer.draftAutosaved')
      failed.value = false
    } catch {
      failed.value = true
    }
  }
  function discardFailed() {
    if (!failed.value || saving.value) return
    draft.value = lastStored?.id === draft.value.id ? lastStored : newComposition()
    past.value = []
    future.value = []
    failed.value = false
    message.value = ''
  }
  function rename(name: string) {
    if (saving.value || draft.value.name === name) return
    draft.value = changed({ ...draft.value, name })
    persist()
  }
  async function refreshIntroduction() {
    const d = draft.value
    if (d.savedAt === undefined || d.originalIntroduction !== undefined || saving.value) return
    try {
      const sheet = await getItem<Sheet>(d.sheetId ?? d.id)
      if (
        sheet?.kind === 'sheet' &&
        sheet.time === d.savedAt &&
        draft.value === d &&
        !saving.value &&
        d.introduction !== sheet.introduction
      )
        draft.value = { ...d, introduction: sheet.introduction }
    } catch {
      // Keep the draft readable. Saving checks the library again before writing.
    }
  }
  function setIntroduction(text: string) {
    if (saving.value || !validIntroduction(text)) return false
    const value = text.trim()
    const d = draft.value
    if ((d.introduction ?? '') === value) return true
    const next = { ...d, introduction: value }
    if (d.savedAt !== undefined) {
      const original = d.originalIntroduction ?? d.introduction ?? ''
      if (original === value) delete next.originalIntroduction
      else next.originalIntroduction = original
    }
    draft.value = changed(next)
    persist()
    return true
  }
  function setRaw(text: string) {
    if (saving.value || text === (draft.value.raw ?? '')) return
    textRevision++
    const offset = text ? (rawRoot.value - root.value) / 12 : 0
    draft.value = changed({ ...draft.value, raw: text, rawOctave: offset || undefined })
    persist()
  }
  function open(source?: Composition) {
    if (failed.value || saving.value) return
    const d = source ? normalizeComposition(source) : newComposition()
    begin(d)
    draft.value = d
    lastStored = d.modified ? d : undefined
    past.value = []
    future.value = []
    message.value = ''
    if (source) persist()
  }
  function remove(id: string) {
    if (saving.value || failed.value) return
    try {
      deleteComposition(id)
      if (id === draft.value.id) open()
    } catch {
      message.value = tr('useComposition.couldnTDeleteTheDraftTry')
    }
  }
  function move(cursor: number, selected = false, gap = 0, end?: number) {
    if (saving.value) return
    const next = { ...music.value, cursor, selected, gap, end }
    if ((next.grid && !selected) || !validPosition(next)) return
    draft.value = { ...draft.value, music: next }
    if (draft.value.modified) persist()
  }
  function snapshot(withNumbers: boolean): HistoryEntry {
    const { music, raw, rawOctave } = draft.value
    return withNumbers ? { music, numbers: { revision: textRevision, raw, rawOctave } } : { music }
  }
  function edit(patch: Partial<Melody>, source?: 'numbers') {
    if (saving.value) return false
    const next = { ...music.value, ...patch }
    // Reject an overlong or invalid layout before changing history or storage.
    try {
      const m = music.value
      if (
        m.grid &&
        (next.grid !== m.grid ||
          next.root !== m.root ||
          next.beats !== m.beats ||
          next.notes.length !== m.notes.length ||
          source === 'numbers')
      )
        throw Error(tr('composition.thisScoreMustKeepItsOriginal'))
      if (draft.value.basis || entry?.length) next.ids = trackNotes(m, next, () => nextId++)
      checkMelody(next)
      prepare(next)
    } catch (e) {
      message.value = e instanceof Error ? e.message : tr('useComposition.checkThePitchAndNoteValue')
      return false
    }
    next.tonicOctave = tonicOctave.value
    past.value = [...past.value.slice(-49), snapshot(source === 'numbers')]
    future.value = []
    draft.value = { ...draft.value, music: next }
    // Commit inserted notes and consume their source in the same storage write.
    if (source === 'numbers') {
      delete draft.value.raw
      delete draft.value.rawOctave
    }
    draft.value = changed(draft.value)
    persist()
    return true
  }
  function undo(redo = false) {
    if (saving.value) return
    const [from, to] = redo ? [future, past] : [past, future]
    const previous = from.value.at(-1)
    if (!previous) return
    from.value = from.value.slice(0, -1)
    // A later paste in the text field must survive undoing an earlier insertion.
    const restoreText = previous.numbers?.revision === textRevision
    to.value = [...to.value, snapshot(restoreText)]
    draft.value = { ...draft.value, music: previous.music }
    if (restoreText) {
      draft.value.raw = previous.numbers?.raw
      draft.value.rawOctave = previous.numbers?.rawOctave
    }
    draft.value = changed(draft.value)
    persist()
  }
  async function save(
    name: string,
    category: string,
    copy: boolean,
    practice?: ScoreInstrument,
    confirmed = false,
    copyIntroduction?: string,
  ) {
    if (saving.value || !canSave.value) return
    saving.value = true
    try {
      const d = {
        ...draft.value,
        practice: practice ?? draft.value.practice,
        name: name.trim() || tr('compositionFiles.myPracticeScore'),
        category: category.trim() || '原创',
      }
      delete d.preview
      if (copy) {
        // Wording entered only in Save As must not modify the source draft.
        if (copyIntroduction !== undefined) d.introduction = copyIntroduction
        else if (d.savedAt !== undefined && d.originalIntroduction === undefined) {
          const source = await getItem<Sheet>(d.sheetId ?? d.id)
          if (source?.kind === 'sheet') d.introduction = source.introduction
        }
        d.id = newComposition().id
        delete d.savedAt
        delete d.sheetId
        delete d.legacy
        delete d.originalIntroduction
      }
      // If the library upgrade was deferred, compare against the same written
      // register as the draft. A no-op save must not change score history.
      const stored = await getItem<Sheet>(d.sheetId ?? d.id)
      const old = stored?.kind === 'sheet' ? normalizeSheet(stored) : stored
      // Earlier versions saved category changes without bumping sheet.time.
      if (old && old.category !== draft.value.category) throw new CompositionConflict()
      // Preserve existing metadata verbatim, including uncategorized sheets.
      if (old && category === old.category) d.category = old.category
      if (old && name === old.name) d.name = old.name
      const result = compositionSheet(d, old)
      if (result !== old) {
        if (
          stored &&
          result.time !== stored.time &&
          !confirmed &&
          (await listPracticeReviews(stored.id)).length
        ) {
          const [before, after] = await Promise.all([scoreVersion(stored), scoreVersion(result)])
          if (before !== after) throw new ReviewWarning()
        }
        if (!(await putSheetIfCurrent(result, stored))) throw new CompositionConflict()
      }
      const clean = !d.raw
      delete d.originalIntroduction
      if (result.introduction) d.introduction = result.introduction
      else delete d.introduction
      const needsDraft =
        clean !== draft.value.clean ||
        result !== old ||
        failed.value ||
        draft.value.originalIntroduction !== undefined ||
        d.introduction !== draft.value.introduction ||
        d.practice !== draft.value.practice ||
        d.name !== draft.value.name ||
        d.category !== draft.value.category
      const basis = stepIds(d.music, plan.value)
      nextId = Math.max(nextId, ...basis.map((id) => id + 1))
      if (!entry?.length) entry = basis
      revision.value = draftRevision(entry, d.music, { ...plan.value, steps: result.steps })
      draft.value = { ...d, savedAt: result.time, clean, basis }
      published = draft.value
      if (copy) {
        past.value = []
        future.value = []
      }
      if (needsDraft) persist()
      message.value = failed.value
        ? tr('useComposition.scoreSavedTrySavingTheDraft')
        : tr('composer.scoreSaved')
      return result
    } finally {
      saving.value = false
    }
  }
  return {
    draft,
    music,
    notes,
    plan,
    fixed,
    revision,
    failed,
    message,
    legacyWarning,
    rawRoot,
    inputRoot,
    tonicOctave,
    saving,
    canSave,
    past,
    future,
    listDrafts,
    persist,
    discardFailed,
    rename,
    setIntroduction,
    refreshIntroduction,
    setRaw,
    open,
    remove,
    move,
    configure,
    edit,
    undo,
    save,
  }
}
