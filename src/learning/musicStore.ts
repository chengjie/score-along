import { invoke, isTauri } from '@tauri-apps/api/core'
import { tr } from '../i18n'

// The song library is independent of the existing score and recording stores.
// All callers use logical asset keys. No script can supply a native path.
const block = 1024 * 1024
const maxFile = 128 * block
const idPattern = /^[a-f0-9]{64}$/
const original = /^original\./i
const storageError = () => new Error(tr('captureStudio.actionIncompleteCheckLocalStorageThe'))
const readError = () => new Error(tr('compositionActions.couldNotReadTheFileCheck'))

export function musicDesktop() {
  // Some browser previews implement just the voice engine. A real macOS
  // WebView also has a window identity (including during tauri dev).
  if (!isTauri() || typeof window === 'undefined') return false
  const host = window as Window & { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: unknown } } }
  return window.location.protocol === 'tauri:' || !!host.__TAURI_INTERNALS__?.metadata?.currentWindow
}

function validate(id: string, keys: string[]) {
  if (
    typeof id !== 'string' ||
    !idPattern.test(id) ||
    new Set(keys).size !== keys.length ||
    keys.some(
      (k) => typeof k !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(k) || k.includes('..'),
    )
  )
    throw new Error(tr('backup.invalidFileFormatOrSize'))
}

export async function musicDigest(data: Uint8Array) {
  const bytes =
    data.buffer instanceof ArrayBuffer
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : Uint8Array.from(data)
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
}

let opening: Promise<IDBDatabase> | undefined
function database() {
  if (opening) return opening
  opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('scorealong-local-music', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('tracks')
      request.result.createObjectStore('assets')
    }
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => {
        db.close()
        opening = undefined
      }
      db.onclose = () => {
        opening = undefined
      }
      resolve(db)
    }
    request.onerror = () => reject(storageError())
  })
  opening.catch(() => {
    opening = undefined
  })
  return opening
}

async function transaction<T>(
  mode: IDBTransactionMode,
  work: (tracks: IDBObjectStore, assets: IDBObjectStore) => () => T,
) {
  const db = await database()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(['tracks', 'assets'], mode)
    tx.onabort = () => reject(storageError())
    try {
      const result = work(tx.objectStore('tracks'), tx.objectStore('assets'))
      tx.oncomplete = () => resolve(result())
    } catch (cause) {
      tx.abort()
      reject(cause)
    }
  })
}

export async function musicList<T>(): Promise<T[]> {
  const rows = musicDesktop()
    ? await invoke<string[]>('music_list').catch(() => {
        throw storageError()
      })
    : await transaction('readonly', (tracks) => {
        const all = tracks.getAll()
        return () => all.result as string[]
      })
  return rows.map((row) => JSON.parse(row) as T)
}

export async function musicWrite<T extends { id: string }>(
  item: T,
  files: Record<string, Uint8Array> = {},
  remove: string[] = [],
  signal?: AbortSignal,
): Promise<void> {
  await write(item, files, remove, false, signal)
}

// Restore must not overwrite corrections from another instance even if its
// track was absent when this window last read the index.
export function musicInsert<T extends { id: string }>(
  item: T,
  files: Record<string, Uint8Array>,
): Promise<boolean> {
  return write(item, files, [], true)
}

// Upload new immutable data before a single index transaction, even for
// multi-file writes. A metadata-only update never reads or rewrites the PCM.
async function write<T extends { id: string }>(
  item: T,
  files: Record<string, Uint8Array>,
  remove: string[],
  onlyNew: boolean,
  signal?: AbortSignal,
): Promise<boolean> {
  const id = item.id
  const snapshot = JSON.stringify(item)
  const entries = Object.entries(files)
  remove = [...remove]
  validate(id, [...Object.keys(files), ...remove])
  if (
    JSON.parse(snapshot)?.id !== id ||
    entries.length > 256 ||
    new TextEncoder().encode(snapshot).length > 4 * block
  )
    throw new Error(tr('backup.invalidFileFormatOrSize'))
  const desktop = musicDesktop()
  const manifest: [string, number, string][] = []
  for (const entry of entries) {
    const data = entry[1]
    if (!(data instanceof Uint8Array) || !data.length || data.byteLength > maxFile)
      throw new Error(tr('backup.invalidFileFormatOrSize'))
    if (!desktop) entry[1] = Uint8Array.from(data)
  }
  for (const [key, data] of entries) {
    signal?.throwIfAborted()
    const hash = await musicDigest(data)
    if (original.test(key) && hash !== id) throw readError()
    manifest.push([key, data.byteLength, hash])
  }
  signal?.throwIfAborted()
  if (!desktop) {
    return transaction('readwrite', (tracks, assets) => {
      signal?.throwIfAborted()
      const save = () => {
        tracks.put(snapshot, id)
        for (const key of remove) assets.delete([id, key])
        for (const [i, [key, data]] of entries.entries()) {
          assets.put({ bytes: data, hash: manifest[i][2] }, [id, key])
        }
      }
      if (!onlyNew) {
        save()
        return () => true
      }
      const existing = tracks.getKey(id)
      existing.onsuccess = () => {
        if (existing.result === undefined) save()
      }
      return () => existing.result === undefined
    })
  }
  const token = entries.length ? crypto.randomUUID() : null
  try {
    if (token) {
      await invoke('music_stage', { id, token, manifest })
      for (const [index, [, data]] of entries.entries()) {
        for (let offset = 0; offset < data.length; offset += block) {
          signal?.throwIfAborted()
          await invoke('music_chunk', data.slice(offset, offset + block), {
            headers: {
              'x-music-token': token,
              'x-music-index': String(index),
              'x-music-offset': String(offset),
            },
          })
        }
      }
    }
    signal?.throwIfAborted()
    return await invoke<boolean>('music_commit', { id, token, item: snapshot, remove, onlyNew })
  } catch {
    if (token) await invoke('music_abort', { token }).catch(() => {})
    signal?.throwIfAborted()
    throw storageError()
  }
}

export async function musicRead(
  id: string,
  key: string,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  validate(id, [key])
  function report(fraction: number) {
    signal?.throwIfAborted()
    onProgress?.(fraction)
    signal?.throwIfAborted()
  }
  report(0)
  try {
    let data: Uint8Array<ArrayBuffer>, hash: string
    if (musicDesktop()) {
      const [length, expected] = await invoke<[number, string]>('music_info', { id, key })
      signal?.throwIfAborted()
      if (!Number.isSafeInteger(length) || length <= 0 || length > maxFile) throw readError()
      hash = expected
      data = new Uint8Array(length)
      for (let offset = 0; offset < length; offset += block) {
        const chunk = await invoke<ArrayBuffer>('music_read', { id, key, offset, hash })
        signal?.throwIfAborted()
        if (chunk.byteLength !== Math.min(block, length - offset)) throw readError()
        data.set(new Uint8Array(chunk), offset)
        const read = offset + chunk.byteLength
        if (read < length) report(read / length)
      }
    } else {
      const asset = await transaction('readonly', (_, assets) => {
        signal?.throwIfAborted()
        const read = assets.get([id, key])
        return () => read.result as { bytes: Uint8Array<ArrayBuffer>; hash: string } | undefined
      })
      signal?.throwIfAborted()
      if (!asset) throw readError()
      data = asset.bytes
      hash = asset.hash
    }
    // A complete byte count alone cannot confirm a usable file.
    if ((original.test(key) && hash !== id) || (await musicDigest(data)) !== hash) throw readError()
    report(1)
    return data
  } catch {
    signal?.throwIfAborted()
    throw readError()
  }
}

export async function musicPurge(id: string): Promise<void> {
  validate(id, [])
  if (musicDesktop()) {
    await invoke('music_purge', { id }).catch(() => {
      throw storageError()
    })
    return
  }
  return transaction('readwrite', (tracks, assets) => {
    tracks.delete(id)
    // Array keys sort after every string in the second position.
    assets.delete(IDBKeyRange.bound([id], [id, []], false, true))
    return () => undefined
  })
}

export async function musicReveal(id: string, key: string): Promise<void> {
  validate(id, [key])
  if (!musicDesktop()) throw readError()
  await invoke('music_reveal', { id, key }).catch(() => {
    throw readError()
  })
}

export type MusicLocation = { path: string; isDefault: boolean; available: boolean }
export type MusicFolderChoice = { path: string; token: string }

// Only the native picker can authorize a destination. Paths are display-only.
async function folderCall<T>(command: string, ...args: [] | [{ reset: boolean } | { token: string }]) {
  if (!musicDesktop()) throw readError()
  try {
    return await invoke<T>(command, ...args)
  } catch (e) {
    const code = e instanceof Error ? e.message : e
    switch (code) {
      case 'busy':
        throw new Error(tr('music.folderBusy'))
      case 'unavailable':
        throw new Error(tr('music.folderUnavailable'))
      case 'conflict':
        throw new Error(tr('music.folderConflict'))
      case 'invalid':
        throw new Error(tr('music.folderInvalid'))
      case 'space':
        throw new Error(tr('music.folderSpace'))
      default:
        throw new Error(tr('music.folderFailed'))
    }
  }
}

export const musicLocation = () => folderCall<MusicLocation>('music_location')
export const musicFolderPick = (reset: boolean) =>
  folderCall<MusicFolderChoice | null>('music_folder_pick', { reset })
export const musicFolderApply = (token: string) =>
  folderCall<MusicLocation & { backup: string | null }>('music_folder_apply', { token })
export const musicFolderReveal = () => folderCall<void>('music_folder_reveal')

export async function appendMusicFile(token: string, data: Uint8Array, offset: number) {
  for (let pos = 0; pos < data.length; pos += block) {
    const chunk = data.slice(pos, pos + block)
    await invoke('music_archive_append', chunk, {
      headers: { 'x-music-token': token, 'x-music-offset': String(offset) },
    })
    offset += chunk.length
  }
  return offset
}

export async function saveFlac(title: string, label: string, data: Uint8Array<ArrayBuffer>) {
  const name = Array.from(title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim())
    .slice(0, 48)
    .join('')
  const flac = (name || 'ScoreAlong') + ' - ' + label + '.flac'
  if (!musicDesktop()) {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([data], { type: 'audio/flac' }))
    link.download = flac
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    return true
  }
  const token = crypto.randomUUID()
  try {
    if ((await invoke('music_archive_begin', { token, writing: true, flac })) === null) return false
    await appendMusicFile(token, data, 0)
    await invoke('music_archive_close', { token, save: true })
    return true
  } catch {
    await invoke('music_archive_close', { token, save: false }).catch(() => {})
    throw storageError()
  }
}

export async function musicFree(): Promise<number | undefined> {
  try {
    if (musicDesktop()) return (await invoke<number | null>('music_free')) ?? undefined
    const { quota, usage } = await navigator.storage.estimate()
    if (quota !== undefined && usage !== undefined) return Math.max(0, quota - usage)
  } catch {
    /* Storage estimates are optional. A failed write is still reported. */
  }
}
