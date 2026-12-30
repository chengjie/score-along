import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  musicDesktop,
  musicDigest,
  musicLocation,
  musicFolderPick,
  musicFolderApply,
  musicFolderReveal,
  musicFree,
  musicList,
  musicPurge,
  musicRead,
  musicReveal,
  musicWrite,
} from '../src/learning/musicStore'
import { exportMusic, importMusic } from '../src/learning/musicBackup'
import {
  loadMusic,
  musicIndex,
  songById,
  type Song,
  type SongSession,
} from '../src/learning/musicLibrary'
import { bytesOf, summarize } from '../src/learning/musicState'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri: () => true }))
const block = 1024 ** 2
const id = 'a'.repeat(64)

beforeEach(() => {
  invoke.mockReset().mockResolvedValue(undefined)
  vi.stubGlobal('window', { location: { protocol: 'tauri:' } })
})
afterEach(() => {
  vi.unstubAllGlobals()
  musicIndex.value = []
})

describe('本地音乐库', () => {
  it('浏览器仅模拟分析引擎时使用独立的浏览器存储，桌面开发窗口使用原生存储', async () => {
    vi.stubGlobal('window', { location: { protocol: 'http:' }, __TAURI_INTERNALS__: { invoke } })
    vi.stubGlobal('navigator', { storage: { estimate: async () => ({ quota: 40, usage: 10 }) } })
    expect(musicDesktop()).toBe(false)
    expect(await musicFree()).toBe(30)
    await expect(musicReveal(id, 'original.bin')).rejects.toThrow()
    await expect(musicLocation()).rejects.toThrow()
    await expect(musicFolderPick(false)).rejects.toThrow()
    await expect(musicFolderApply('untrusted')).rejects.toThrow()
    await expect(musicFolderReveal()).rejects.toThrow()
    expect(invoke).not.toHaveBeenCalled()
    vi.stubGlobal('window', {
      location: { protocol: 'http:' },
      __TAURI_INTERNALS__: { metadata: { currentWindow: { label: 'main' } } },
    })
    expect(musicDesktop()).toBe(true)
  })

  it('目录选择可取消，确认切换只回传原生令牌，恢复默认走相同流程', async () => {
    const location = { path: '/music', available: true, isDefault: true }
    const chosen = { path: '/external/ScoreAlong Music', token: 'choice' }
    const result = { ...location, path: chosen.path, isDefault: false, backup: '/backup' }
    invoke
      .mockResolvedValueOnce(location)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(chosen)
      .mockResolvedValueOnce(result)
      .mockResolvedValueOnce({ path: location.path, token: 'reset' })
      .mockResolvedValueOnce({ ...location, backup: null })
    expect(await musicLocation()).toEqual(location)
    expect(await musicFolderPick(false)).toBeNull()
    const selection = await musicFolderPick(false)
    expect(await musicFolderApply(selection!.token)).toEqual(result)
    const reset = await musicFolderPick(true)
    expect(await musicFolderApply(reset!.token)).toEqual({ ...location, backup: null })
    await musicFolderReveal()
    expect(invoke.mock.calls).toEqual([
      ['music_location'],
      ['music_folder_pick', { reset: false }],
      ['music_folder_pick', { reset: false }],
      ['music_folder_apply', { token: 'choice' }],
      ['music_folder_pick', { reset: true }],
      ['music_folder_apply', { token: 'reset' }],
      ['music_folder_reveal'],
    ])
  })

  it.each([
    ['busy', '分析队列'],
    ['unavailable', '重新连接磁盘'],
    ['conflict', '目标目录已存在'],
    ['invalid', '可写入的位置'],
    ['space', '目标磁盘空间不足'],
    ['failed', '音乐目录操作失败'],
    ['internal information', '音乐目录操作失败'],
  ])('目录操作错误 %s 显示本地化提示', async (code, hint) => {
    invoke.mockRejectedValueOnce(code)
    await expect(musicFolderApply('choice')).rejects.toThrow(hint)
  })

  it('保存快照与清理缓存只更新索引，不重新上传音频', async () => {
    const item = { id, title: 'old' }
    const writing = musicWrite(item, {}, ['a.pcm'])
    item.title = 'new'
    await writing
    const raw = JSON.stringify({ id, title: 'old' })
    expect(invoke).toHaveBeenCalledExactlyOnceWith('music_commit', {
      id,
      item: raw,
      token: null,
      remove: ['a.pcm'],
      onlyNew: false,
    })
    invoke.mockResolvedValueOnce([raw])
    expect(await musicList()).toEqual([{ id, title: 'old' }])
  })

  it('按二进制分块写入、读取原音，正确处理缓冲区偏移和最后一块', async () => {
    const audio = new Uint8Array(block + 11).fill(5).subarray(3, -2)
    audio[block] = 11
    const hash = await musicDigest(audio)
    await musicWrite({ id: hash }, { 'original.wav': audio })
    const calls = invoke.mock.calls
    expect(calls.map((call) => call[0])).toEqual([
      'music_stage',
      'music_chunk',
      'music_chunk',
      'music_commit',
    ])
    expect(calls[0][1].manifest).toEqual([['original.wav', audio.byteLength, hash]])
    expect(calls[1][1].byteLength).toBe(block)
    expect(calls[2][1]).toEqual(audio.subarray(block))
    expect(calls[2][2].headers).toMatchObject({
      'x-music-index': '0',
      'x-music-offset': String(block),
      'x-music-token': calls[0][1].token,
    })
    invoke
      .mockResolvedValueOnce([audio.length, hash])
      .mockResolvedValueOnce(calls[1][1].buffer)
      .mockResolvedValueOnce(calls[2][1].buffer)
    expect(await musicDigest(await musicRead(hash, 'original.wav'))).toBe(hash)
  })

  it('拒绝越界路径、内容摘要冲突、重复键和损坏数据，上传失败撤销暂存', async () => {
    const files = { 'v.json': new Uint8Array([1, 2]) }
    await expect(musicWrite({ id }, files, ['v.json'])).rejects.toThrow()
    await expect(musicWrite({ id }, { 'original.mp3': files['v.json'] })).rejects.toThrow()
    await expect(musicPurge('../bad')).rejects.toThrow()
    await expect(musicRead(id, '../other')).rejects.toThrow()
    expect(invoke).not.toHaveBeenCalled()
    invoke.mockResolvedValueOnce(undefined).mockRejectedValueOnce('disk full')
    await expect(musicWrite({ id }, files)).rejects.toThrow()
    expect(invoke.mock.calls.map((call) => call[0])).toEqual([
      'music_stage',
      'music_chunk',
      'music_abort',
    ])
    invoke.mockResolvedValueOnce([2, id]).mockResolvedValueOnce(new ArrayBuffer(2))
    await expect(musicRead(id, 'v.json')).rejects.toThrow()
    invoke.mockResolvedValueOnce([2, id]).mockResolvedValueOnce(new ArrayBuffer(1))
    await expect(musicRead(id, 'v.json')).rejects.toThrow()
  })
})

async function backupFixture(includeVoices = false) {
  const data = new Map<string, Uint8Array>()
  const note = { start: 0, end: 0.5, midi: 72, reviewed: true }
  const active: SongSession['active'] = {
    notes: [note],
    baseline: [{ ...note, midi: 71 }],
    highOnly: false,
    undo: [],
    draft: note,
    index: 0,
    position: 0.2,
    timing: { bpm: 100, meter: '4/4', fifths: 0, downbeat: 0 },
    standard: false,
  }
  const session: SongSession = {
    active,
    other: { ...active, position: 0.1 },
    originalMode: true,
    detail: 'test',
  }
  const raw = bytesOf(session)
  const songs: Song[] = []
  for (const i of [1, 2, 3]) {
    const bytes = new Uint8Array([i, 2, 3, 4])
    const id = await musicDigest(bytes)
    const versions = [0, 1].map(() => ({
      id: crypto.randomUUID(),
      created: 2,
      engine: 'native' as const,
      method: 'auto' as const,
      mode: 'mix' as const,
      a4: 440,
      signature: 'test',
      duration: 1,
      leadBytes: 64000,
      leadRate: 16000,
      elapsed: 10,
      resultBytes: raw.length,
      ...summarize(session),
    }))
    const song: Song = {
      schema: 1,
      id,
      title: String(i),
      artist: 'Example',
      filename: 'song.flac',
      original: 'original.flac',
      type: 'audio/flac',
      bytes: bytes.length,
      duration: 1,
      tags: ['example'],
      favorite: true,
      created: 1,
      opened: 1,
      versions,
      current: versions[1].id,
      links: [{ id: 'score1', version: versions[1].id, original: true }],
      job: { state: 'running', order: 1, mode: 'mix', method: 'auto', a4: 440 },
    }
    if (i === 1) versions[1].leadBytes = 0
    if (i === 2) Object.assign(versions[1], { leadRate: 22050, leadBytes: 88200 })
    data.set(id + song.original, bytes)
    for (const v of versions) {
      data.set(id + v.id + '.json', raw)
      if (includeVoices && v.leadBytes)
        data.set(
          id + v.id + '.pcm',
          new Uint8Array(new Float32Array(v.leadRate).fill(0.125 * i).buffer),
        )
    }
    if (i === 3) song.removed = 10
    songs.push(song)
  }
  const recorded: string[] = []
  const chunks: Uint8Array[] = []
  let archive = new Uint8Array()
  invoke.mockImplementation(async (name, args) => {
    switch (name) {
      case 'music_list':
        return []
      case 'music_info': {
        const value = data.get(args.id + args.key)!
        return [value.length, await musicDigest(value)]
      }
      case 'music_read':
        return data.get(args.id + args.key)!.buffer
      case 'music_archive_begin':
        return args.writing ? 0 : archive.length
      case 'music_archive_append':
        chunks.push(args)
        return
      case 'music_archive_close':
        if (args.save) archive = new Uint8Array(await new Blob(chunks as BlobPart[]).arrayBuffer())
        return
      case 'music_archive_read':
        return archive.slice(args.offset, args.offset + args.length).buffer
      case 'music_stage':
        recorded.push(...args.manifest.map(([name]: [string]) => name))
        return
      case 'music_commit':
        return args.onlyNew
      case 'music_free':
        return 1024 ** 3
    }
  })
  await loadMusic()
  musicIndex.value = songs
  const ids = [...songs.map((s) => s.id), songs[0].id]
  expect(await (includeVoices ? exportMusic(ids, true) : exportMusic(ids))).toBe(true)
  musicIndex.value = []
  return { songs, archive, recorded }
}

describe('独立音乐备份', () => {
  it('按需备份各版本的人声，保留两种采样率，已清理的缓存仍为空', async () => {
    const { songs, recorded } = await backupFixture(true)
    expect(await importMusic()).toEqual({ added: 2, skipped: 0 })
    expect(songById(songs[0].id)!.versions.map((v) => v.leadBytes)).toEqual([64000, 0])
    expect(songById(songs[1].id)!.versions.map((v) => v.leadBytes)).toEqual([64000, 88200])
    const uploads = invoke.mock.calls.filter((c) => c[0] === 'music_chunk')
    const voices = recorded.flatMap((key, i) =>
      key.endsWith('.pcm') ? [new Float32Array(uploads[i][1].buffer)] : [],
    )
    expect(voices.map((pcm) => [pcm.length, pcm[0]])).toEqual([
      [16000, 0.125],
      [16000, 0.25],
      [22050, 0.25],
    ])
  })
  it('人声摘要不匹配时拒绝整份备份', async () => {
    const { archive, recorded } = await backupFixture(true)
    archive[archive.length - 1] ^= 1
    await expect(importMusic()).rejects.toThrow()
    expect(recorded).toEqual([])
  })
  it.each(['samples', 'NaN'])('即使摘要已更新也拒绝无效的人声数据 %s', async (kind) => {
    const { archive, recorded } = await backupFixture(true)
    const view = new DataView(archive.buffer)
    const length = view.getUint32(76, true)
    const metadata = JSON.parse(new TextDecoder().decode(archive.subarray(80, 80 + length)))
    const v = metadata.song.versions[0]
    if (kind === 'samples') v.leadBytes += 40
    else {
      const start = 80 + length + metadata.song.bytes + v.resultBytes
      view.setFloat32(start, Number.NaN, true)
      metadata.voices[0] = await musicDigest(archive.subarray(start, start + v.leadBytes))
    }
    const encoded = bytesOf(metadata)
    expect(encoded.length).toBe(length)
    archive.set(encoded, 80)
    archive.set(new TextEncoder().encode(await musicDigest(encoded)), 12)
    await expect(importMusic()).rejects.toThrow()
    expect(recorded).toEqual([])
  })
  it('单曲总量限制计入所有人声，在申请缓存前拒绝超限备份', async () => {
    const { songs } = await backupFixture()
    const song = songs[0]
    song.versions = Array.from({ length: 6 }, () => ({
      ...song.versions[0],
      id: crypto.randomUUID(),
      duration: 600,
      leadRate: 22050,
      leadBytes: 600 * 22050 * 4,
    }))
    song.current = song.versions[0].id
    song.links = []
    musicIndex.value = [song]
    invoke.mockClear()
    await expect(exportMusic([song.id], true)).rejects.toThrow()
    expect(invoke.mock.calls.some(([name]) => name === 'music_read' || name === 'music_info')).toBe(
      false,
    )
    expect(invoke.mock.calls.at(-1)?.[1].save).toBe(false)
  })
  it('保留全部版本、双模式校正和曲谱关联，排除最近删除、人声和任务，已有歌曲不覆盖', async () => {
    const { songs, recorded } = await backupFixture()
    expect(await importMusic()).toEqual({ added: 2, skipped: 0 })
    const restored = songById(songs[0].id)!
    expect(restored.current).toBe(songs[0].current)
    expect(restored.links).toEqual(songs[0].links)
    expect(restored.job).toBeUndefined()
    expect(restored.versions.map((v) => v.leadBytes)).toEqual([0, 0])
    expect(recorded).toEqual(
      songs.slice(0, 2).flatMap((s) => [s.original, ...s.versions.map((v) => v.id + '.json')]),
    )
    expect(songs[0].versions[0].leadBytes).toBe(64000)
    const uploaded = invoke.mock.calls.filter((call) => call[0] === 'music_chunk')
    const result = JSON.parse(new TextDecoder().decode(uploaded[1][1]))
    expect(result.active.notes[0].reviewed).toBe(true)
    expect(result.other.position).toBe(0.1)
    expect(result.originalMode).toBe(true)
    restored.title = 'local'
    restored.removed = 3
    expect(await importMusic()).toEqual({ added: 0, skipped: 2 })
    expect(songById(restored.id)).toMatchObject({ title: 'local', removed: 3 })
    expect(songById(songs[2].id)).toBeUndefined()
  })
  it('最后一首损坏时整份拒绝，不写入前面的歌曲', async () => {
    const { archive, recorded } = await backupFixture()
    archive[archive.length - 1] ^= 1
    await expect(importMusic()).rejects.toThrow()
    expect(recorded).toEqual([])
    expect(musicIndex.value).toHaveLength(0)
  })
  it('取消原生对话框不会写库', async () => {
    invoke.mockResolvedValueOnce(null)
    expect(await importMusic()).toBeUndefined()
    expect(invoke).toHaveBeenCalledTimes(1)
  })
})
