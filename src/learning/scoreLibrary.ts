import { catalog, edition, stages } from './repertoire'
import type { Sheet } from './scoreFiles'
import { signature } from './notation'

export function initialFilters() {
  return { query: '', category: '', instrument: '', low: 0, high: 127, speed: 200 }
}
export type LibraryFilters = ReturnType<typeof initialFilters>

export function rangeError(f: LibraryFilters) {
  if (![f.low, f.high].every((n) => Number.isInteger(n) && n >= 0 && n <= 127))
    return 'MIDI 音高请填写 0 到 127 的整数。'
  if (f.low > f.high) return '最低音不能高于最高音。'
  if (!Number.isInteger(f.speed) || f.speed < 30 || f.speed > 200)
    return '速度上限请填写 30 到 200 的整数。'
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

export function keyName(s: Sheet) {
  const fifths = s.steps[0]?.fifths
  if (fifths == null) return ''
  return signature[7 + fifths]?.replace('b', '♭').replace('#', '♯') ?? ''
}
export function meter(s: Sheet) {
  const step = s.steps[0]
  return step?.beats && step.unit ? step.beats + '/' + 4 / step.unit : ''
}

export function filterEntries(entries: LibraryEntry[], f: LibraryFilters, graded: boolean) {
  if (graded && rangeError(f)) return []
  const term = f.query.trim().toLowerCase()
  return entries.filter(({ sheet: s, work }) => {
    if (!graded && !s.star) return false
    if (f.category && f.category !== (s.category || '未分类') && f.category !== work?.grade)
      return false
    if (term) {
      const fields = [s.name, s.category, ...(s.tags ?? []), keyName(s), meter(s)]
      if (work) fields.push(work.key, work.author, work.style, work.skill, work.grade)
      if (!fields.join(' ').toLowerCase().includes(term)) return false
    }
    if (!graded) return true
    if (s.bpm > f.speed) return false
    return (
      (f.low === 0 && f.high === 127) ||
      s.steps.every((step) => step.midi == null || (step.midi >= f.low && step.midi <= f.high))
    )
  })
}
