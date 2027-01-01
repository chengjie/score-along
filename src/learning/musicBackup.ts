import { invoke } from '@tauri-apps/api/core'
import { tr } from '../i18n'
import { exclusive, loadMusic, musicIndex, songById, type Song, type Version } from './musicLibrary'
import {
  bytesOf,
  cacheStats,
  clone,
  readResult,
  stemBytes,
  validate,
  validateIndex,
} from './musicState'
import { checkStem, stemKey, stemLength, stemPartsFor, readStemFile } from './musicStems'
import {
  appendMusicFile,
  musicDesktop,
  musicDigest,
  musicFree,
  musicInsert,
  musicList,
  musicRead,
} from './musicStore'

// SAMUSIC1: magic + little-endian count, then a record per song.
// Each record has a length-prefixed SHA-256 checked JSON header, the raw
// original (digest = song ID), and each checked result in version order.
// An optional voices array supplies a digest for each included PCM file
// immediately after its result. Legacy backups omit the array and the PCM.
// Optional trailing FLAC files keep vocals and backing first, followed by harmony for trios.
const magic = 'SAMUSIC1'
const block = 1024 ** 2
const maxSongs = 100000
const maxHeader = 4 * block + 32768
const decoder = new TextDecoder('utf-8', { fatal: true })
type Bytes = Uint8Array<ArrayBuffer>
type Read = (offset: number, length: number) => Promise<Bytes>
type Header = { song: Song; hashes: string[]; voices?: (string | null)[]; stems?: string[] }
type RecordInfo = Header & { offset: number }
const isDigest = (h: unknown) => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h)

function checkSong(song: Song) {
  validateIndex(song)
  validate(!song.removed && !song.job && typeof song.favorite === 'boolean')
  validate(
    Number.isSafeInteger(song.bytes) &&
      song.versions.length +
        song.versions.filter((v) => v.leadBytes).length +
        (song.stems ? stemPartsFor(song.stems).length : 0) <=
        255,
  )
  validate(
    song.versions.every(
      (v) =>
        Number.isSafeInteger(v.resultBytes) &&
        Number.isSafeInteger(v.leadBytes) &&
        v.leadBytes % 4 === 0,
    ),
  )
  validate(cacheStats(song) - stemBytes(song) <= 256 * block)
}

function checkHeader({ song, hashes, voices, stems }: Header) {
  checkSong(song)
  validate(
    song.stems
      ? Array.isArray(stems) &&
          stems.length === stemPartsFor(song.stems).length &&
          stems.every(isDigest)
      : stems === undefined,
  )
  validate(Array.isArray(hashes) && hashes.length === song.versions.length && hashes.every(isDigest))
  if (voices === undefined) validate(song.versions.every((v) => v.leadBytes === 0))
  else
    validate(
      Array.isArray(voices) &&
        voices.length === song.versions.length &&
        song.versions.every((v, i) => (v.leadBytes ? isDigest(voices[i]) : voices[i] === null)),
    )
}

function checkVoice(data: Bytes, v: Version) {
  validate(data.byteLength === v.leadBytes && data.byteLength % 4 === 0)
  const samples = new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4)
  validate(Math.abs(samples.length - v.duration * v.leadRate) <= 3)
  for (let i = 0; i < samples.length; i++) validate(Number.isFinite(samples[i]))
}

function prefix(text: string, number: number) {
  const bytes = new Uint8Array(text.length + 4)
  bytes.set(new TextEncoder().encode(text))
  new DataView(bytes.buffer).setUint32(text.length, number, true)
  return bytes
}

function parsePrefix(bytes: Bytes) {
  return {
    text: decoder.decode(bytes.subarray(0, -4)),
    number: new DataView(bytes.buffer, bytes.byteOffset, bytes.length).getUint32(
      bytes.length - 4,
      true,
    ),
  }
}

async function close(token: string, save: boolean) {
  await invoke('music_archive_close', { token, save })
}

export async function exportMusic(ids: string[], includeVoices = false): Promise<boolean> {
  await loadMusic()
  const selected = [...new Set(ids)].filter((id) => {
    const song = songById(id)
    return song && !song.removed
  })
  if (!selected.length) return false
  validate(selected.length <= maxSongs)
  const token = musicDesktop() ? crypto.randomUUID() : undefined
  const parts: Blob[] = []
  let offset = 0
  async function append(data: Bytes) {
    if (!token) {
      parts.push(new Blob([data]))
      return
    }
    offset = await appendMusicFile(token, data, offset)
  }
  try {
    if (token && (await invoke('music_archive_begin', { token, writing: true })) === null) return false
    await append(prefix(magic, selected.length))
    for (const id of selected) {
      // Serialize only the current song with its own pending edits.
      await exclusive(id, async (current) => {
        validate(current && !current.removed)
        const song = clone(current)
        delete song.job
        if (!includeVoices) {
          delete song.stems
          for (const version of song.versions) version.leadBytes = 0
        }
        checkSong(song)
        const hashes: string[] = []
        const voices: (string | null)[] | undefined = includeVoices ? [] : undefined
        const results: Bytes[] = []
        for (const v of song.versions) {
          const raw = await musicRead(id, v.id + '.json')
          readResult(raw, v)
          results.push(raw)
          hashes.push(await musicDigest(raw))
          if (v.leadBytes) {
            const pcm = await musicRead(id, v.id + '.pcm')
            checkVoice(pcm, v)
            results.push(pcm)
            voices?.push(await musicDigest(pcm))
          } else voices?.push(null)
        }
        let stems: string[] | undefined
        if (song.stems) {
          stems = []
          for (const part of stemPartsFor(song.stems)) {
            const data = await readStemFile(song, part)
            results.push(data)
            stems.push(await musicDigest(data))
          }
        }
        const header = bytesOf({ song, hashes, voices, stems })
        validate(header.length <= maxHeader)
        const audio = await musicRead(id, song.original)
        validate(audio.length === song.bytes)
        await append(prefix(await musicDigest(header), header.length))
        await append(header)
        await append(audio)
        for (const data of results) await append(data)
      })
    }
    if (token) {
      await close(token, true)
    } else {
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob(parts, { type: 'application/octet-stream' }))
      link.download = 'ScoreAlong-Music.samusic'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    }
    return true
  } catch (error) {
    if (token) await close(token, false).catch(() => {})
    throw error instanceof Error
      ? error
      : Error(tr('captureStudio.actionIncompleteCheckLocalStorageThe'))
  }
}

async function readAssets(
  read: Read,
  { offset, song, hashes, voices, stems }: RecordInfo,
  retain: boolean,
) {
  const files: Record<string, Uint8Array> = {}
  const audio = await read(offset, song.bytes)
  validate((await musicDigest(audio)) === song.id)
  if (retain) files[song.original] = audio
  offset += song.bytes
  for (const [i, v] of song.versions.entries()) {
    const raw = await read(offset, v.resultBytes)
    validate((await musicDigest(raw)) === hashes[i])
    readResult(raw, v)
    if (retain) files[v.id + '.json'] = raw
    offset += v.resultBytes
    if (v.leadBytes) {
      const pcm = await read(offset, v.leadBytes)
      validate((await musicDigest(pcm)) === voices?.[i])
      checkVoice(pcm, v)
      if (retain) files[v.id + '.pcm'] = pcm
      offset += v.leadBytes
    }
  }
  if (song.stems) {
    for (const [i, part] of stemPartsFor(song.stems).entries()) {
      const length = stemLength(song.stems, part)
      validate(length !== undefined)
      const bytes = await read(offset, length)
      checkStem(bytes, song.stems, part)
      validate((await musicDigest(bytes)) === stems?.[i])
      if (retain) files[stemKey(song.stems, part)] = bytes
      offset += length
    }
  }
  return files
}

async function restore(size: number, read: Read) {
  validate(Number.isSafeInteger(size) && size >= 12)
  const first = parsePrefix(await read(0, 12))
  validate(first.text === magic && first.number >= 1 && first.number <= maxSongs)
  const seen = new Set<string>()
  const records: RecordInfo[] = []
  let offset = 12,
    required = 0
  await loadMusic()
  // Verify the entire backup before changing the library, including the
  // last track. Read it again per song to bound memory and detect changes.
  for (let i = 0; i < first.number; i++) {
    const { text, number } = parsePrefix(await read(offset, 68))
    offset += 68
    validate(number > 0 && number <= maxHeader && offset + number <= size)
    const bytes = await read(offset, number)
    validate((await musicDigest(bytes)) === text)
    const header = JSON.parse(decoder.decode(bytes)) as Header
    checkHeader(header)
    const { song } = header
    validate(!seen.has(song.id))
    seen.add(song.id)
    offset += number
    const total = cacheStats(song)
    validate(offset + total <= size)
    const info = { ...header, offset }
    await readAssets(read, info, false)
    records.push(info)
    if (!songById(song.id)) required += total + number
    offset += total
  }
  validate(offset === size)
  const space = await musicFree()
  if (required && space !== undefined && space < required + block) throw Error(tr('music.space'))
  let added = 0
  for (const info of records) {
    await exclusive(info.song.id, async (existing) => {
      if (existing) return // includes recently deleted items
      const inserted = await musicInsert(info.song, await readAssets(read, info, true))
      const song = inserted ? info.song : (await musicList<Song>()).find((s) => s.id === info.song.id)
      if (song) {
        validateIndex(song)
        musicIndex.value = [song, ...musicIndex.value.filter((s) => s.id !== song.id)]
      }
      if (inserted) added++
    })
  }
  return { added, skipped: records.length - added }
}

function choose() {
  return new Promise<File | undefined>((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.samusic'
    input.oncancel = () => resolve(undefined)
    input.onchange = () => resolve(input.files?.[0])
    input.click()
  })
}

export async function importMusic(): Promise<{ added: number; skipped: number } | undefined> {
  try {
    if (!musicDesktop()) {
      const file = await choose()
      if (!file) return
      return await restore(
        file.size,
        async (offset, length) =>
          new Uint8Array(await file.slice(offset, offset + length).arrayBuffer()),
      )
    }
    const token = crypto.randomUUID()
    const size = await invoke<number | null>('music_archive_begin', { token, writing: false })
    if (size === null) return
    try {
      return await restore(size, async (offset, length) => {
        const out = new Uint8Array(length)
        for (let pos = 0; pos < length; pos += block) {
          const count = Math.min(block, length - pos)
          const data = await invoke<ArrayBuffer>('music_archive_read', {
            token,
            offset: offset + pos,
            length: count,
          })
          validate(data.byteLength === count)
          out.set(new Uint8Array(data), pos)
        }
        return out
      })
    } finally {
      await close(token, false)
    }
  } catch (error) {
    if (error instanceof Error && !(error instanceof SyntaxError || error instanceof TypeError))
      throw error
    throw Error(tr('music.damaged'))
  }
}
