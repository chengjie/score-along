import { ref, shallowRef } from 'vue'
import { tr } from '../i18n'
import { analyzeSong, decodeMusic, digest, probeDuration, engineFor, signatureFor } from './musicAudio'
import { songInfo } from './musicMetadata'
import {
  musicFree,
  musicList,
  musicPurge,
  musicRead,
  musicWrite,
  musicInsert,
  saveFlac,
} from './musicStore'
import { readStemFile, type StemPart } from './musicStems'
import {
  bytesOf,
  clone,
  coerceError,
  readResult,
  summarize,
  supported,
  validate,
  validateIndex,
} from './musicState'
import type { Song, SongSession, Version, Options } from './musicTypes'
export type { Song, Version, SongSession, Options }
export const musicIndex = shallowRef<Song[]>([])
export const musicActivity = shallowRef<{
  id: string
  progress: number
  stage: string
  started: number
}>()
export const queuePaused = ref(false)
export const libraryFailure = ref('')
export const musicWriting = ref(false)
export const songById = (id: string) => musicIndex.value.find((s) => s.id === id)
const writes = new Map<string, Promise<unknown>>()
let loading: Promise<void> | undefined
let worker: AbortController | undefined
let pumping = false
let lastOrder = 0

export function loadMusic() {
  if (!loading)
    loading = musicList<Song>()
      .then((rows) => {
        for (const song of rows) {
          validateIndex(song)
          // Preserve jobs from other builds for explicit cancellation. They
          // must never be retried as analyses or leave the queue on hold.
          const job = song.job
          if (job && (job.state === 'running' || (job.separation && job.state === 'queued')))
            job.state = 'interrupted'
        }
        musicIndex.value = rows
        if (rows.some((s) => s.job?.state === 'queued')) queuePaused.value = true
      })
      .catch((e) => {
        loading = undefined
        throw e
      })
  return loading
}

// Coalesce changes against the most recently committed record. A progress
// save, background model job and rename must never restore stale metadata.
export function exclusive<T>(id: string, fn: (old?: Song) => Promise<T>): Promise<T> {
  const work = (writes.get(id) ?? Promise.resolve()).catch(() => {}).then(() => fn(songById(id)))
  writes.set(id, work)
  musicWriting.value = true
  function done() {
    if (writes.get(id) === work) writes.delete(id)
    musicWriting.value = writes.size > 0
  }
  work.then(done, done)
  return work
}
export async function commit(song: Song, files?: Record<string, Uint8Array>, remove?: string[]) {
  validateIndex(song)
  await musicWrite(song, files, remove)
  musicIndex.value = [song, ...musicIndex.value.filter((s) => s.id !== song.id)]
  return song
}
export function changeSong(
  id: string,
  mutation: (song: Song) => void,
  files?: Record<string, Uint8Array>,
  remove?: string[],
) {
  return exclusive(id, async (old) => {
    validate(old)
    const song = clone(old)
    mutation(song)
    return commit(song, files, remove)
  })
}
export async function addMusic(file: File) {
  await loadMusic()
  if (!file.size || file.size > 128 * 1024 ** 2) throw Error(tr('music.size'))
  const bytes = new Uint8Array(await file.arrayBuffer())
  const id = await digest(bytes)
  return exclusive(id, async (existing) => {
    if (existing) {
      const song = existing.removed ? await commit({ ...existing, removed: undefined }) : existing
      return { song, duplicate: true }
    }
    const free = await musicFree()
    if (free !== undefined && free < file.size + 1024 ** 2) throw Error(tr('music.space'))
    const duration = await probeDuration(file)
    const info = await songInfo(bytes, file.name)
    const ext =
      file.name.match(/\.(mp3|flac|wav|m4a|ogg|aac|aiff|aif|opus|caf|webm|mp4)$/i)?.[1].toLowerCase() ??
      'bin'
    const song: Song = {
      schema: 1,
      id,
      filename: file.name,
      original: 'original.' + ext,
      type: file.type,
      bytes: file.size,
      duration,
      ...info,
      tags: [],
      favorite: false,
      created: Date.now(),
      opened: 0,
      versions: [],
      links: [],
    }
    validateIndex(song)
    const inserted = await musicInsert(song, { [song.original]: bytes })
    const record = inserted ? song : (await musicList<Song>()).find((s) => s.id === id)
    validate(record)
    validateIndex(record)
    musicIndex.value = [record, ...musicIndex.value.filter((s) => s.id !== id)]
    return { song: record, duplicate: !inserted }
  })
}
export async function readSession(song: Song, v: Version) {
  const raw = await musicRead(song.id, v.id + '.json')
  return readResult(raw, v)
}
export async function readVoice(
  song: Song,
  v: Version,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
) {
  if (!v.leadBytes) return
  const bytes = await musicRead(song.id, v.id + '.pcm', onProgress, signal)
  signal?.throwIfAborted()
  validate(bytes.byteLength === v.leadBytes && bytes.byteLength % 4 === 0)
  const lead = new AudioBuffer({
    numberOfChannels: 1,
    sampleRate: v.leadRate,
    length: bytes.byteLength / 4,
  })
  lead.getChannelData(0).set(new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4))
  return lead
}
export function saveSession(id: string, version: string, session: SongSession) {
  const bytes = bytesOf(session),
    stats = summarize(session)
  return changeSong(
    id,
    (song) => {
      const v = song.versions.find((item) => item.id === version)
      validate(v)
      const revised = { ...v, ...stats, resultBytes: bytes.length }
      readResult(bytes, revised)
      Object.assign(v, revised)
      song.opened = Date.now()
      song.lastVersion = version
    },
    { [version + '.json']: bytes },
  )
}
export function clearVoices(id: string) {
  return exclusive(id, async (old) => {
    validate(old && !old.job)
    const song = clone(old)
    const removed = song.versions.filter((v) => v.leadBytes).map((v) => v.id + '.pcm')
    for (const v of song.versions) v.leadBytes = 0
    return commit(song, {}, removed)
  })
}
export function removeVersion(id: string, version: string) {
  return exclusive(id, async (old) => {
    validate(old && old.current !== version && !old.links.some((link) => link.version === version))
    const song = clone(old)
    const v = song.versions.find((x) => x.id === version)
    validate(v)
    song.versions = song.versions.filter((x) => x.id !== version)
    if (song.lastVersion === version) delete song.lastVersion
    return commit(song, {}, [version + '.json', ...(v.leadBytes ? [version + '.pcm'] : [])])
  })
}
export function trashSong(id: string, restore = false) {
  return changeSong(id, (song) => {
    if (song.job?.state === 'running') throw Error(tr('music.stopFirst'))
    if (!restore) delete song.job
    song.removed = restore ? undefined : Date.now()
  })
}
export function purgeSong(id: string) {
  return exclusive(id, async (song) => {
    validate(song?.removed)
    await musicPurge(id)
    musicIndex.value = musicIndex.value.filter((s) => s.id !== id)
  })
}

export async function exportStem(song: Song, part: StemPart) {
  const data = await readStemFile(song, part)
  const labels = {
    vocals: song.stems?.engine === 'trio' ? 'musicEditor.lead' : 'musicEditor.voice',
    instrumental: 'musicEditor.backing',
    harmony: 'musicEditor.harmony',
  }
  return saveFlac(song.title || song.filename, tr(labels[part]), data)
}

export async function enqueueMusic(id: string, options: Options, force = false) {
  const signature = await signatureFor(await engineFor(options), options)
  let reused: string | undefined
  await changeSong(id, (s) => {
    if (s.removed || !supported(s)) throw Error(tr('music.listenOnly'))
    if (s.job?.separation) throw Error(tr('music.stemJobUnavailable'))
    if (s.job?.state === 'running' || s.job?.state === 'queued') return
    if (!force) {
      const found = s.versions.find((v) => v.signature === signature)
      if (found) {
        reused = found.id
        delete s.job
        return
      }
    }
    lastOrder = musicIndex.value.reduce(
      (n, q) => Math.max(n, (q.job?.order ?? 0) + 1),
      Math.max(Date.now(), lastOrder + 1),
    )
    s.job = { ...options, state: 'queued', order: lastOrder }
  })
  void pump()
  return reused
}
export function resumeQueue() {
  queuePaused.value = false
  libraryFailure.value = ''
  void pump()
}
export async function cancelMusic(id: string) {
  if (musicActivity.value?.id === id) worker?.abort()
  await changeSong(id, (s) => {
    delete s.job
  })
}
export function prioritize(id: string) {
  const first = Math.min(Date.now(), ...musicIndex.value.map((s) => s.job?.order ?? Infinity))
  return changeSong(id, (s) => {
    if (s.job?.state === 'queued') s.job.order = first - 1
  })
}
async function pump() {
  if (pumping) return
  pumping = true
  try {
    while (!queuePaused.value) {
      const next = musicIndex.value
        .filter((s) => !s.removed && s.job?.state === 'queued' && !s.job.separation)
        .sort((a, b) => a.job!.order - b.job!.order)[0]
      if (!next) break
      const { id } = next
      const controller = new AbortController()
      worker = controller
      const signal = controller.signal,
        started = performance.now()
      const update = (progress: number, stage: string) => {
        if (!signal.aborted) musicActivity.value = { id, progress, stage, started }
      }
      update(0, tr('vocalImport.readingAudio'))
      try {
        const song = await changeSong(id, (s) => {
          if (s.job?.state === 'queued') s.job.state = 'running'
        })
        if (song.job?.state !== 'running' || song.job.separation || song.removed) continue
        const { mode, method, a4 } = song.job,
          options = { mode, method, a4 }
        const bytes = await musicRead(id, song.original)
        signal.throwIfAborted()
        const audio = await decodeMusic(bytes)
        const result = await analyzeSong(audio, options, signal, update)
        signal.throwIfAborted()
        const { pcm, session, signature, engine, leadRate, warning } = result
        const raw = bytesOf(session)
        const v: Version = {
          id: crypto.randomUUID(),
          created: Date.now(),
          ...options,
          signature,
          engine,
          leadRate,
          warning,
          duration: audio.duration,
          ...summarize(session),
          resultBytes: raw.length,
          leadBytes: pcm?.length ?? 0,
          elapsed: performance.now() - started,
        }
        readResult(raw, v)
        update(0.99, tr('music.writing'))
        await changeSong(
          id,
          (s) => {
            signal.throwIfAborted()
            validate(!s.removed && s.job?.state === 'running')
            s.versions.unshift(v)
            s.current ??= v.id
            delete s.job
          },
          { [v.id + '.json']: raw, ...(pcm ? { [v.id + '.pcm']: pcm } : {}) },
        )
      } catch (e) {
        if (!signal.aborted)
          await changeSong(id, (s) => {
            if (s.job) {
              s.job.state = 'failed'
              s.job.error = coerceError(e)
            }
          })
      } finally {
        worker = undefined
        musicActivity.value = undefined
      }
    }
  } catch (e) {
    queuePaused.value = true
    libraryFailure.value = coerceError(e)
    // Even the status write failed. The disk still contains the last good
    // result. Expose a retry without waiting for a process restart.
    musicIndex.value = musicIndex.value.map((s) =>
      s.job?.state === 'running'
        ? { ...s, job: { ...s.job, state: 'failed', error: libraryFailure.value } }
        : s,
    )
  } finally {
    pumping = false
  }
}
