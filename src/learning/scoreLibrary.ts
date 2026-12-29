import { tr, locale, uiLabel } from '../i18n'
import { catalog, categoryLabel, edition, editionWork, scoreTitle, stages, study } from './repertoire'
import type { Composition } from './composition'
import type { Sheet } from './scoreFiles'
import { signature } from './notation'
import { harmonicaKey, type HarmonicaTuning } from './harmonicaPractice'

export function initialFilters() {
  return { query: '', category: '', instrument: '', low: 0, high: 127, speed: 200 }
}
export type LibraryFilters = ReturnType<typeof initialFilters>

export function rangeError(f: LibraryFilters) {
  if (![f.low, f.high].every((n) => Number.isInteger(n) && n >= 0 && n <= 127))
    return tr('scoreLibrary.enterAWholeNumberFrom0')
  if (f.low > f.high) return tr('scoreLibrary.theLowestPitchCanTExceed')
  if (!Number.isInteger(f.speed) || f.speed < 30 || f.speed > 200)
    return tr('scoreLibrary.enterAWholeNumberFrom30')
  return ''
}

const builtIns = catalog
  .map((work) => ({ work, sheet: edition(work) }))
  .sort((a, b) => stages.indexOf(a.work.grade) - stages.indexOf(b.work.grade))

export type LibraryEntry = {
  sheet: Sheet
  local: boolean
  work?: (typeof catalog)[number]
}

export function scoreGrade({ work, sheet }: LibraryEntry) {
  const grade = work?.grade || sheet.category.trim()
  return stages.includes(grade) ? grade : undefined
}

// A stored edition owns the user's tags, bookmarks and star. Never replace it
// with a fresh copy, or merge two distinct imports just because names match.
export function libraryEntries(saved: Sheet[]): LibraryEntry[] {
  const local = new Map(saved.map((s) => [s.id, s]))
  const classics = builtIns.map(({ sheet, work }) => {
    const copy = local.get(sheet.id)
    local.delete(sheet.id)
    return { sheet: copy ?? sheet, local: !!copy, work }
  })
  return [...Array.from(local.values(), (sheet) => ({ sheet, local: true })), ...classics]
}

export function keyName(s: Pick<Sheet, 'steps'>) {
  const fifths = s.steps[0]?.fifths
  if (fifths == null) return ''
  return signature[7 + fifths]?.replace('b', '♭').replace('#', '♯') ?? ''
}
export function meter(s: Pick<Sheet, 'steps'>) {
  const step = s.steps[0]
  return step?.beats && step.unit ? step.beats + '/' + 4 / step.unit : ''
}

// Search both the stored values and the labels currently shown. Keep the same
// metadata available in the library, Favorites and the command palette.
export function scoreSearchText(s: Sheet) {
  const category = s.category || '未分类'
  const fields = [s.name, category, ...(s.tags ?? []), keyName(s), meter(s), s.introduction]
  const title = scoreTitle(s)
  if (title !== s.name) fields.push(title)
  const translated = categoryLabel(category)
  if (translated !== category) fields.push(translated)
  const work = editionWork(s.id)
  if (work) {
    const metadata = [work.key, work.author, work.style, work.skill, work.grade]
    if (!s.introduction) metadata.push(study[work.id][3], work.guide, work.harmony)
    fields.push(...metadata, ...metadata.map(uiLabel))
  }
  return fields.join(' ')
}

export function filterEntries(
  entries: LibraryEntry[],
  f: LibraryFilters,
  graded: boolean,
  tunings?: ReadonlyMap<string, HarmonicaTuning>,
) {
  if (graded && rangeError(f)) return []
  const term = f.query.trim().toLowerCase()
  return entries.filter(({ sheet: s, work }) => {
    if (!graded && !s.star) return false
    if (f.category && f.category !== (s.category || '未分类') && f.category !== work?.grade)
      return false
    if (term && !scoreSearchText(s).toLowerCase().includes(term)) return false
    if (!graded) return true
    if (s.bpm > f.speed) return false
    const offset = f.instrument === '口琴' ? harmonicaKey(s, tunings?.get(s.id)).shift : 0
    return (
      (f.low === 0 && f.high === 127) ||
      s.steps.every(
        (step) => step.midi == null || (step.midi + offset >= f.low && step.midi + offset <= f.high),
      )
    )
  })
}

// A library edition may have several historical drafts. Keep the source
// link by ID, but only advertise a draft as resumable on that exact edition.
export function libraryDrafts(drafts: Composition[], sheets: Sheet[]) {
  const local = new Map(sheets.map((sheet) => [sheet.id, sheet]))
  return drafts
    .filter((draft) => !draft.clean || draft.raw?.trim())
    .map((draft) => {
      const linked = draft.savedAt !== undefined
      const sheet = linked ? local.get(draft.sheetId ?? draft.id) : undefined
      const stale =
        linked &&
        (!sheet ||
          sheet.time !== draft.savedAt ||
          sheet.category !== draft.category ||
          (draft.music.tonicOctave ?? 4) !== (sheet.tonicOctave ?? 4))
      const label = stale
        ? sheet
          ? tr('scoreLibrary.originalUpdated')
          : tr('scoreLibrary.originalRemoved')
        : draft.legacy
          ? tr('scoreLibrary.legacyDraft')
          : linked
            ? tr('scoreLibrary.unsavedChanges')
            : tr('scoreLibrary.newScore')
      return { draft, sheet, stale, label }
    })
}
export type LibraryDraft = ReturnType<typeof libraryDrafts>[number]

export function filterDrafts(drafts: LibraryDraft[], query: string) {
  const term = query.trim().toLowerCase()
  if (!term) return drafts
  return drafts.filter(({ draft, sheet, label }) =>
    [
      draft.name,
      draftTitle(draft),
      draft.category,
      categoryLabel(draft.category),
      draft.introduction,
      label,
      sheet?.name,
      sheet && scoreTitle(sheet),
      ...(sheet?.tags ?? []),
    ]
      .join(' ')
      .toLowerCase()
      .includes(term),
  )
}

export function draftTitle(draft: Composition) {
  return (
    scoreTitle({ id: draft.sheetId ?? draft.id, name: draft.name }).trim() ||
    tr('scoreLibrary.untitledScore')
  )
}

export function draftTime(time: number) {
  const d = new Date(time)
  if (!Number.isFinite(d.getTime()) || time < 1) return tr('scoreLibrary.localDraft')
  return d.toLocaleString(locale.value, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}
