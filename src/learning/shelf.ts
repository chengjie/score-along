import { ref } from 'vue'
export const revision = ref(0)
// Only user documents and song settings are writable from the UI. Legacy
// items can still be restored through mergeItems after archive validation.
export function canStore(kind: string) {
  return kind === 'sheet' || kind === 'vocalSetup' || kind === 'tape'
}
export type Item = { id: string; kind: string; time: number }
let db: Promise<IDBDatabase> | undefined
function open() {
  if (!db) {
    db = new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('studio-learning', 1)
      r.onupgradeneeded = () =>
        r.result.createObjectStore('items', { keyPath: 'id' }).createIndex('kind', 'kind')
      r.onsuccess = () => resolve(r.result)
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
    t.onabort = () => reject(t.error ?? Error('本地存储不可用'))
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
export async function keysFor(kind: string) {
  return tx('readonly', (s) => s.index('kind').getAllKeys(kind))
}
export async function getItem<T extends Item>(id: string): Promise<T | undefined> {
  return tx('readonly', (s) => s.get(id))
}
export async function put(item: Item) {
  if (!canStore(item.kind)) return
  await tx('readwrite', (s) => s.put(JSON.parse(JSON.stringify(item))))
}
export async function saveGroup(items: Item[]) {
  items = items.filter((i) => canStore(i.kind))
  if (!items.length) return
  await tx('readwrite', (s) => {
    let req = s.put(JSON.parse(JSON.stringify(items[0])))
    for (const item of items.slice(1)) req = s.put(JSON.parse(JSON.stringify(item)))
    return req
  })
}
export async function remove(id: string) {
  await tx('readwrite', (s) => s.delete(id))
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
