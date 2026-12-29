import { tr } from '../i18n'
import type { ArchiveItem } from './archive'
import { scoreVersion, validPracticeReview, type PracticeReview } from './practiceReview'
import type { Sheet } from './scoreFiles'
import { normalizeSheet } from './scoreRegister'
import type { Tape } from './tape'

type Change = { original: Sheet; sheet: Sheet; before: string; after: string }

// Compute both content fingerprints outside the IndexedDB write transaction.
// Only scores with an explicit old reference can acquire a new version.
async function prepare(sheets: Sheet[]) {
  const changes = new Map<string, Change>()
  for (const original of sheets) {
    const sheet = normalizeSheet(original)
    if (sheet === original) continue
    const before = await scoreVersion(original)
    const after = await scoreVersion(sheet)
    changes.set(sheet.id, { original, sheet, before, after })
  }
  // A recording may have a review ID even when only the audio was saved.
  // Distinguish absent reviews from those tied to a different edition.
  const recordings = new Map<string, { tape: string; sheet: string } | null>()
  function review(row: PracticeReview) {
    const change = changes.get(row.sheet)
    recordings.set(row.id, null)
    // For piano, guitar and voice the actual target has changed. Leave those
    // takes on their original version, as for any other edit to the score.
    if (
      !change ||
      row.version !== change.before ||
      row.instrument !== 'harmonica' ||
      row.harmonicaShift ||
      !validPracticeReview(row)
    )
      return row
    if (row.tape) recordings.set(row.id, { tape: row.tape, sheet: row.sheet })
    return { ...row, version: change.after, harmonicaShift: 12 }
  }
  function tape(row: Tape) {
    if (row.harmonicaShift) return row
    // A graded clip has an explicit link. An independent take follows the
    // original sounding pitches of its linked score. Never rewrite audio.
    const link = row.reviewId ? recordings.get(row.reviewId) : undefined
    if (link === undefined) {
      if (!row.sheet || !changes.has(row.sheet)) return row
    } else if (!link || link.tape !== row.id || (row.sheet !== undefined && row.sheet !== link.sheet))
      return row
    return { ...row, harmonicaShift: 12 }
  }
  return { changes, review, tape }
}

// Called on validated, newly decoded data before a restore merges records by ID.
export async function normalizeArchive(items: ArchiveItem[]) {
  const plan = await prepare(items.filter((row): row is Sheet => row.kind === 'sheet'))
  if (!plan.changes.size) return
  for (const [i, row] of items.entries()) {
    if (row.kind === 'sheet') items[i] = plan.changes.get(row.id)?.sheet ?? row
    if (row.kind === 'practiceReview') items[i] = plan.review(row)
  }
  for (const [i, row] of items.entries()) if (row.kind === 'tape') items[i] = plan.tape(row)
}

// A single transaction makes the score, matching reviews and linked recordings
// visible together. Do not load the entire audio library into memory.
export async function upgradeRegisters(db: IDBDatabase) {
  const sheets = await new Promise<Sheet[]>((resolve, reject) => {
    const read = db.transaction('items').objectStore('items').index('kind').getAll('sheet')
    read.onsuccess = () => resolve(read.result.filter((s: Sheet) => s.tonicOctave === 5))
    read.onerror = () => reject(read.error)
  })
  if (!sheets.length) return
  const plan = await prepare(sheets)
  if (!plan.changes.size) return
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('items', 'readwrite')
    const store = tx.objectStore('items')
    tx.oncomplete = () => resolve()
    tx.onabort = () =>
      reject(tx.error ?? Error(tr('registerMigration.scoreRegisterConversionIncomplete')))
    // Concurrent windows may have updated a bookmark, edited the score or
    // already upgraded it. Recheck the exact snapshot before applying a plan.
    for (const [id, { original, sheet }] of plan.changes) {
      const check = store.get(id)
      check.onsuccess = () => {
        if (JSON.stringify(check.result) !== JSON.stringify(original)) plan.changes.delete(id)
        else store.put(sheet)
      }
    }
    function visit<T>(kind: string, convert: (row: T) => T, done?: () => void) {
      const request = store.index('kind').openCursor(kind)
      request.onsuccess = () => {
        const cursor = request.result
        if (!cursor) return done?.()
        const row: T = cursor.value
        const next = convert(row)
        if (row !== next) cursor.update(next)
        cursor.continue()
      }
    }
    visit('practiceReview', plan.review, () => visit('tape', plan.tape))
  })
}
