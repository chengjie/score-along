import { tr } from '../i18n'
import { ref } from 'vue'
import { validEarReview, type EarReview } from './earReview'
import { validPracticeReview, type PracticeReview } from './practiceReview'
import type { Sheet } from './scoreFiles'
import { upgradeRegisters } from './registerMigration'
export const revision = ref(0)
// Unversioned logs remain import-only. Reviews have a separate schema.
export function canStore(kind: string) {
  return (
    kind === 'sheet' ||
    kind === 'vocalSetup' ||
    kind === 'tape' ||
    kind === 'practiceReview' ||
    kind === 'earReview'
  )
}
export type Item = { id: string; kind: string; time: number }
let db: Promise<IDBDatabase> | undefined
function open() {
  if (!db) {
    db = new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('studio-learning', 1)
      r.onupgradeneeded = () =>
        r.result.createObjectStore('items', { keyPath: 'id' }).createIndex('kind', 'kind')
      r.onsuccess = () => {
        const connection = r.result
        // The old register remains playable if the atomic conversion fails
        // (for example, when local storage is full). Retry on the next launch.
        void upgradeRegisters(connection)
          .catch(() => {
            console.warn('曲谱音区转换未完成，已保留原谱和历史记录。')
          })
          .then(() => resolve(connection))
      }
      r.onerror = () => reject(r.error)
    })
    db.catch(() => {
      db = undefined
    })
  }
  return db
}
async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>) {
  const conn = await open()
  return new Promise<T>((resolve, reject) => {
    const t = conn.transaction('items', mode)
    t.onabort = () => reject(t.error ?? Error(tr('shelf.localStorageUnavailable')))
    try {
      const req = run(t.objectStore('items'))
      t.oncomplete = () => {
        if (mode === 'readwrite') revision.value++
        resolve(req.result)
      }
    } catch (error) {
      t.abort()
      reject(error)
    }
  })
}
export async function list<T extends Item>(kind?: string): Promise<T[]> {
  const data = await tx('readonly', (s) => (kind ? s.index('kind').getAll(kind) : s.getAll()))
  return data.sort((a, b) => b.time - a.time)
}
export async function listEarReviews(): Promise<EarReview[]> {
  const rows = await tx('readonly', (store) => store.index('kind').getAll('earReview'))
  return rows.filter(validEarReview).sort((a, b) => b.time - a.time)
}
export async function keysFor(kind: string) {
  return tx('readonly', (s) => s.index('kind').getAllKeys(kind))
}
export async function getItem<T extends Item>(id: string): Promise<T | undefined> {
  return tx('readonly', (s) => s.get(id))
}
function writable(item: Item) {
  if (item.kind === 'practiceReview' && !validPracticeReview(item))
    throw Error(tr('shelf.invalidScoreRecord'))
  if (item.kind === 'earReview' && !validEarReview(item))
    throw Error(tr('shelf.invalidEarTrainingRecord'))
  return canStore(item.kind)
}
export async function put(item: Item) {
  if (!writable(item)) return
  // Snapshot a live round before waiting for the database to open.
  const data = JSON.parse(JSON.stringify(item))
  await tx('readwrite', (s) => s.put(data))
}

// Reading a sheet, checking its history and asking the player for confirmation
// can span multiple transactions. Recheck the exact snapshot in the write
// transaction, including metadata that doesn't change the edition timestamp.
function checkedWrite(
  store: IDBObjectStore,
  data: Item,
  previous: Sheet | undefined,
  conflict: () => void,
) {
  const current = store.get(data.id)
  current.onsuccess = () => {
    if (JSON.stringify(current.result) !== JSON.stringify(previous)) return conflict()
    // Some storage engines reject a write synchronously inside the request
    // callback. Abort so the editor can keep the pending draft for retry.
    try {
      store.put(data)
    } catch {
      store.transaction.abort()
    }
  }
  return current
}
export async function putSheetIfCurrent(sheet: Sheet, previous?: Sheet) {
  const data = JSON.parse(JSON.stringify(sheet))
  let matched = true
  await tx('readwrite', (store) =>
    checkedWrite(store, data, previous, () => {
      matched = false
    }),
  )
  return matched
}

export async function saveGroup(items: Item[], previous?: Sheet[]) {
  items = items.filter(writable)
  if (!items.length) return
  const snapshots = previous && new Map(previous.map((s) => [s.id, s]))
  await tx('readwrite', (s) => {
    // A tag or favorite change must not replace newer library metadata.
    const requests = items.map((item) => {
      const data = JSON.parse(JSON.stringify(item))
      if (!snapshots) return s.put(data)
      return checkedWrite(s, data, snapshots.get(item.id), () => s.transaction.abort())
    })
    return requests[0]
  })
}
export async function remove(id: string) {
  await tx('readwrite', (s) => s.delete(id))
}

// Traverse only the review index without loading the audio library or holding
// the rest of the user's review history in memory. No new database version.
function reviewsFor(
  store: IDBObjectStore,
  sheet: string,
  visit: (cursor: IDBCursorWithValue) => void,
  id?: string,
) {
  const request =
    id === undefined ? store.index('kind').openCursor('practiceReview') : store.openCursor(id)
  request.onsuccess = () => {
    const cursor = request.result
    if (!cursor) return
    if (cursor.value.kind === 'practiceReview' && cursor.value.sheet === sheet) visit(cursor)
    cursor.continue()
  }
  return request
}
export async function listPracticeReviews(sheet: string): Promise<PracticeReview[]> {
  const results: PracticeReview[] = []
  await tx('readonly', (store) =>
    reviewsFor(store, sheet, (cursor) => {
      if (validPracticeReview(cursor.value)) results.push(cursor.value)
    }),
  )
  return results.sort((a, b) => b.time - a.time)
}
export async function removePracticeReviews(sheet: string, id?: string) {
  await tx('readwrite', (store) => reviewsFor(store, sheet, (cursor) => cursor.delete(), id))
}
export async function removeScoreWithReviews(sheet: string, expected?: Sheet) {
  await tx('readwrite', (store) => {
    const current = store.get(sheet)
    current.onsuccess = () => {
      // A library dialog can remain open while a different window edits the
      // score. Never delete newer work or its reviews using a stale selection.
      if (expected && JSON.stringify(current.result) !== JSON.stringify(expected)) {
        store.transaction.abort()
        return
      }
      if (current.result?.kind === 'sheet') store.delete(sheet)
      reviewsFor(store, sheet, (cursor) => cursor.delete())
    }
    return current
  })
}

export async function mergeItems(items: Item[]) {
  return tx('readwrite', (s) => {
    const req = s.getAllKeys()
    req.onsuccess = () => {
      const ids = new Set(req.result)
      for (const row of items) if (!ids.has(row.id)) s.add(row)
    }
    return req
  })
}
