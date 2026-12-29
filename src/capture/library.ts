import { tr } from '../i18n'
import { activeKey, pack, selectSlot, type Bank, type Entry } from './bank'
import type { Level } from '../samples'
import type { Reed } from '../music'

let connection: Promise<IDBDatabase> | undefined
let database = 'studio-reeds'
export async function isolatedLibrary(check: () => Promise<void>) {
  if (connection) throw Error('Database already open')
  const previous = database
  database = 'studio-check-' + crypto.randomUUID()
  try {
    await check()
  } finally {
    const db = await open()
    db.close()
    connection = undefined
    const request = indexedDB.deleteDatabase(database)
    database = previous
    await new Promise<void>((resolve, reject) => {
      request.onsuccess = () => resolve()
      request.onerror = () => reject(request.error)
    })
  }
}
function open() {
  if (!connection) {
    connection = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(database, 1)
      req.onupgradeneeded = () => {
        req.result.createObjectStore('banks', { keyPath: 'id' })
        req.result.createObjectStore('takes')
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    connection.catch(() => {
      connection = undefined
    })
  }
  return connection
}
async function transaction<T>(
  mode: IDBTransactionMode,
  run: (banks: IDBObjectStore, takes: IDBObjectStore, done: (v: T) => void) => void,
) {
  const db = await open()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(['banks', 'takes'], mode)
    let result: T
    tx.oncomplete = () => resolve(result)
    tx.onabort = () => reject(tx.error ?? Error(tr('library.couldnTUpdateSoundLibrary')))
    try {
      run(tx.objectStore('banks'), tx.objectStore('takes'), (v) => {
        result = v
      })
    } catch (error) {
      tx.abort()
      reject(error)
    }
  })
}
export function listBanks() {
  return transaction<Bank[]>('readonly', (banks, _, done) => {
    const req = banks.getAll()
    req.onsuccess = () => done(req.result)
  })
}
export function createBank(name: string, topD: boolean, entries: Entry[] = []) {
  const id = crypto.randomUUID()
  const bank: Bank = { id, name: name.trim(), topD, slots: entries.map((t) => t.key) }
  return transaction<Bank>('readwrite', (banks, takes, done) => {
    banks.add(bank)
    for (const entry of entries) takes.add(entry, [id, entry.key])
    done(bank)
  })
}
export function changeBank(
  id: string,
  edit: { name: string } | { entry: Entry } | { remove: number } | { delete: true },
) {
  return transaction<Bank>('readwrite', (banks, takes, done) => {
    const req = banks.get(id)
    req.onsuccess = () => {
      const bank: Bank = req.result
      if (!bank) {
        banks.transaction.abort()
        return
      }
      if ('delete' in edit) {
        takes.delete(IDBKeyRange.bound([id, 0], [id, 143]))
        banks.delete(id)
      } else {
        if ('name' in edit) bank.name = edit.name.trim()
        else if ('entry' in edit) {
          const key = edit.entry.key
          if (!bank.slots.includes(key)) bank.slots.push(key)
          takes.put(edit.entry, [id, key])
        } else {
          bank.slots = bank.slots.filter((k) => k !== edit.remove)
          takes.delete([id, edit.remove])
        }
        banks.put(bank)
      }
      done(bank)
    }
  })
}
export function readEntry(id: string, key: number) {
  return transaction<Entry | undefined>('readonly', (_, takes, done) => {
    const req = takes.get([id, key])
    req.onsuccess = () => done(req.result)
  })
}
const counters = new Map<string, number>()
export function cycle(id: string, entry: Entry): Entry {
  const { variations, ...main } = entry
  if (!variations?.length) return main
  const k = id + ':' + entry.key
  const index = (counters.get(k) ?? 0) % (variations.length + 1)
  counters.set(k, index + 1)
  return index ? { key: entry.key, ...variations[index - 1] } : main
}
// Load every affected slot in one transaction so a failed batch never overwrites existing notes.
export function addTakes(id: string, entries: Entry[]) {
  return transaction<number>('readwrite', (banks, takes, done) => {
    const req = banks.get(id)
    req.onsuccess = () => {
      const bank: Bank = req.result
      if (!bank || !entries.length) {
        banks.transaction.abort()
        return
      }
      let total = 0,
        left = entries.length
      for (const e of entries) {
        const read = takes.get([id, e.key])
        read.onsuccess = () => {
          const first: Entry | undefined = read.result
          const merged = first
            ? {
                ...first,
                variations: [
                  ...(first.variations ?? []),
                  { rate: e.rate, hz: e.hz, loop: e.loop, pcm: e.pcm },
                  ...(e.variations ?? []),
                ],
              }
            : e
          if ((merged.variations?.length ?? 0) > 3) {
            banks.transaction.abort()
            return
          }
          if (!first) bank.slots.push(e.key)
          takes.put(merged, [id, e.key])
          total += 1 + (e.variations?.length ?? 0)
          if (!--left) {
            banks.put(bank)
            done(total)
          }
        }
      }
    }
  })
}
export async function personal(hz: number, level: Level, reed?: Reed) {
  const id = localStorage.getItem(activeKey)
  if (!id) return
  return transaction<Entry | undefined>('readonly', (banks, takes, done) => {
    const req = banks.get(id)
    req.onsuccess = () => {
      const key = req.result && selectSlot(req.result, hz, level, reed)
      if (key === undefined) return done(undefined)
      const take = takes.get([id, key])
      take.onsuccess = () => done(take.result ? cycle(id, take.result) : undefined)
    }
  })
}
export function exportBank(id: string) {
  return transaction<string>('readonly', (banks, takes, done) => {
    const bank = banks.get(id)
    const entries = takes.getAll(IDBKeyRange.bound([id, 0], [id, 143]))
    entries.onsuccess = () => {
      if (!bank.result || entries.result.length !== bank.result.slots.length) {
        banks.transaction.abort()
        return
      }
      done(pack(bank.result, entries.result))
    }
  })
}

// Import all banks in a single transaction. Never replace an existing take.
export function mergeBanks(data: { id: string; name: string; topD: boolean; entries: Entry[] }[]) {
  return transaction<void>('readwrite', (banks, takes, done) => {
    const req = banks.getAll()
    req.onsuccess = () => {
      const existing = new Map<string, Bank>(req.result.map((b) => [b.id, b]))
      for (const { id, name, topD, entries } of data) {
        const bank: Bank = existing.get(id) ?? { id, name, topD, slots: [] }
        if (bank.topD !== topD) {
          banks.transaction.abort()
          return
        }
        for (const entry of entries)
          if (!bank.slots.includes(entry.key)) {
            bank.slots.push(entry.key)
            takes.add(entry, [id, entry.key])
          }
        banks.put(bank)
      }
      done()
    }
  })
}
