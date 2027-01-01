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
  saveFlac,
} from '../src/learning/musicStore'
import { stemKey } from '../src/learning/musicStems'
import { exportMusic, importMusic } from '../src/learning/musicBackup'
import {
  exportStem,
  loadMusic,
  musicIndex,
  readVoice,
  songById,
  type Song,
  type SongSession,
} from '../src/learning/musicLibrary'
import { bytesOf, summarize, validateIndex } from '../src/learning/musicState'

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
    ['busy', '任务队列'],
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

  it('上传第一轨后取消会撤销暂存，不提交索引或移除上一批文件', async () => {
    const controller = new AbortController()
    const pair = {
      'new.vocals.flac': new Uint8Array([1]),
      'new.instrumental.flac': new Uint8Array([2]),
    }
    invoke.mockImplementation(async (name) => {
      if (name === 'music_chunk') controller.abort()
    })
    await expect(
      musicWrite({ id }, pair, ['old.vocals.flac', 'old.instrumental.flac'], controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(invoke.mock.calls.map(([command]) => command)).toEqual([
      'music_stage',
      'music_chunk',
      'music_abort',
    ])
    expect(invoke.mock.calls[2][1].token).toBe(invoke.mock.calls[0][1].token)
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
    const progress = vi.fn()
    expect(await musicDigest(await musicRead(hash, 'original.wav', progress))).toBe(hash)
    expect(progress.mock.calls).toEqual([[0], [block / audio.length], [1]])
  })

  it('取到第一块后取消，不再读取下一块或上报完成', async () => {
    const task = new AbortController()
    const reason = new DOMException('cancelled', 'AbortError')
    const progress = vi.fn((fraction: number) => {
      if (fraction > 0) task.abort(reason)
    })
    invoke.mockResolvedValueOnce([2 * block, id]).mockResolvedValueOnce(new ArrayBuffer(block))
    await expect(musicRead(id, 'original.wav', progress, task.signal)).rejects.toBe(reason)
    expect(progress.mock.calls).toEqual([[0], [0.5]])
    expect(invoke.mock.calls.map(([name]) => name)).toEqual(['music_info', 'music_read'])
  })

  it('人声缓存读取过程中取消，不发送延迟返回的进度，不分配音频', async () => {
    const task = new AbortController()
    const reason = new DOMException('cancelled', 'AbortError')
    const progress = vi.fn()
    invoke.mockResolvedValueOnce([2 * block, id]).mockImplementationOnce(async () => {
      task.abort(reason)
      return new ArrayBuffer(block)
    })
    const version = { id: 'voice', leadBytes: 2 * block } as Song['versions'][number]
    await expect(readVoice({ id } as Song, version, progress, task.signal)).rejects.toBe(reason)
    expect(progress.mock.calls).toEqual([[0]])
    expect(invoke).toHaveBeenCalledTimes(2)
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
    const progress = vi.fn()
    await expect(musicRead(id, 'v.json', progress)).rejects.toThrow()
    expect(progress.mock.calls).toEqual([[0]])
    invoke.mockResolvedValueOnce([2, id]).mockResolvedValueOnce(new ArrayBuffer(1))
    await expect(musicRead(id, 'v.json')).rejects.toThrow()
  })
})

it('单轨导出取消时不写文件，写入失败时不保存残缺的 FLAC', async () => {
  const data = new Uint8Array([1, 2, 3])
  invoke.mockResolvedValueOnce(null)
  expect(await saveFlac('a/b', '人声', data)).toBe(false)
  expect(invoke.mock.calls).toEqual([
    ['music_archive_begin', { token: expect.any(String), writing: true, flac: 'a_b - 人声.flac' }],
  ])
  invoke.mockResolvedValueOnce(0).mockRejectedValueOnce(Error('full'))
  await expect(saveFlac('a/b', '伴奏', data)).rejects.toThrow()
  expect(invoke).toHaveBeenLastCalledWith('music_archive_close', {
    token: expect.any(String),
    save: false,
  })
})

// Only STREAMINFO and the byte payload are consumed by backup and export.
// Distinct trailing markers catch substitutions without bringing in an encoder.
function sampleFlac(marker: number) {
  const bytes = new Uint8Array(44)
  const header = new DataView(bytes.buffer)
  header.setUint32(0, 0x664c6143)
  header.setUint32(4, 0x80000022)
  header.setUint32(18, (44100 << 12) | (1 << 9) | (15 << 4))
  header.setUint32(22, 44100)
  bytes[43] = marker
  return bytes
}

async function backupFixture(
  includeVoices = false,
  practice?: Song['practice'],
  method?: 'lite' | 'trio' | 'compare',
) {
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
    if (i === 2) {
      Object.assign(versions[1], { leadRate: 22050, leadBytes: 88200 })
      song.links.push(
        { id: 'score2', version: versions[1].id, original: false, scoreOffset: -0.075 },
        { id: 'score3', version: versions[0].id, original: true, scoreOffset: 0.25 },
      )
    }
    if (i === 1 && practice) {
      song.practice = practice
      song.versions = []
      song.links = []
      delete song.current
      delete song.job
    }
    if (i === 1 && method) {
      const vocals = sampleFlac(1)
      const instrumental = sampleFlac(2)
      song.libraryMix = { vocalVolume: 0.84, backingVolume: 0 }
      song.stems = {
        id: crypto.randomUUID(),
        engine: method === 'compare' ? 'trio' : method,
        created: 1,
        frames: 44100,
        vocalsBytes: vocals.length,
        instrumentalBytes: instrumental.length,
      }
      data.set(id + stemKey(song.stems, 'vocals'), vocals)
      data.set(id + stemKey(song.stems, 'instrumental'), instrumental)
      if (song.stems.engine === 'trio') {
        const harmony = sampleFlac(3)
        song.libraryMix.harmonyVolume = 0
        song.stems.harmonyBytes = harmony.length
        data.set(id + stemKey(song.stems, 'harmony'), harmony)
        if (method === 'compare')
          song.stems.choices = { vocals: 'hq', instrumental: 'karaoke', harmony: 'hq' }
      }
    }
    data.set(id + song.original, bytes)
    for (const v of song.versions) {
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
  const practice = {
    lrc: '[00:00.25]<00:00.25>测<00:00.50>试',
    offset: -0.125,
    range: { start: 0.125, end: 0.875 },
  }
  const playback = { speed: 0.85, shift: -2, octave: 1 }
  const key = 'reference-v1'
  const settings = {
    ...practice,
    ...playback,
    ignored: [{ key, start: 0, end: 0.25 }],
    history: [{ ...playback, key, at: 1, start: 0, end: 1, reference: 1, voiced: 0.8, inTune: 0.75 }],
  }
  it('同一份音乐备份兼容无练唱设置的旧歌曲和未分析的练唱歌曲', async () => {
    const { songs } = await backupFixture(false, practice)
    expect(await importMusic()).toEqual({ added: 2, skipped: 0 })
    expect(songById(songs[0].id)).toMatchObject({ schema: 1, practice, versions: [] })
    expect(songById(songs[1].id)).not.toHaveProperty('practice')
  })
  it('跟歌练唱的音区、调、速度、忽略标记和摘要随音乐备份往返', async () => {
    const { songs } = await backupFixture(false, settings)
    expect(await importMusic()).toEqual({ added: 2, skipped: 0 })
    expect(songById(songs[0].id)?.practice).toEqual(settings)
  })
  it('音乐备份保留自由八度设置，旧的固定音区摘要保持原样', async () => {
    const mode = { octave: 0, freeOctave: true }
    const history = [
      { ...settings.history[0], ...mode, at: 2, toleranceCents: 75 as const },
      ...settings.history,
    ]
    const mixed = { ...settings, ...mode, history }
    const { songs } = await backupFixture(false, mixed)
    expect(await importMusic()).toEqual({ added: 2, skipped: 0 })
    expect(songById(songs[0].id)?.practice).toEqual(mixed)
  })
  it('同一歌曲保留旧关联与不同标准谱的歌词时间偏移，拒绝超出量化范围的偏移', async () => {
    const { songs } = await backupFixture()
    expect(await importMusic()).toEqual({ added: 2, skipped: 0 })
    const restored = songById(songs[1].id)!
    expect(restored.links).toEqual(songs[1].links)
    expect(restored.links[0]).not.toHaveProperty('scoreOffset')
    for (const scoreOffset of [NaN, Infinity, -0.251, 0.251, null, '0.1']) {
      const link = { ...restored.links[0], scoreOffset }
      expect(() => validateIndex({ ...restored, links: [link] } as Song)).toThrow()
    }
  })
  it.each(['选段起止颠倒', '吻合时长超过演唱时长'])('备份中练唱%s时拒绝整份导入', async (reason) => {
    const { archive, recorded } = await backupFixture(false, settings)
    const length = new DataView(archive.buffer).getUint32(76, true)
    const header = JSON.parse(new TextDecoder().decode(archive.subarray(80, 80 + length)))
    if (reason === '选段起止颠倒')
      header.song.practice.range = { start: practice.range.end, end: practice.range.start }
    else header.song.practice.history[0].inTune = 0.95
    const encoded = bytesOf(header)
    expect(encoded.length).toBe(length)
    archive.set(encoded, 80)
    archive.set(new TextEncoder().encode(await musicDigest(encoded)), 12)
    await expect(importMusic()).rejects.toThrow()
    expect(recorded).toEqual([])
    expect(musicIndex.value).toEqual([])
  })

  it.each([
    ['lite', true],
    ['lite', false],
    ['trio', true],
    ['trio', false],
    ['compare', true],
    ['compare', false],
  ] as const)('%s 备份 FLAC 选项 %s 均保留试听和练唱音量', async (method, include) => {
    const mix = {
      ...practice,
      vocalVolume: 0.28,
      backingVolume: 0.63,
      ...(method === 'lite' ? {} : { harmonyVolume: 0.72 }),
    }
    const { songs, recorded } = await backupFixture(include, mix, method)
    expect(await importMusic()).toEqual({ added: 2, skipped: 0 })
    const stems = songs[0].stems!
    const restored = songById(songs[0].id)!
    expect(restored.practice).toEqual(mix)
    expect(restored.libraryMix).toEqual(songs[0].libraryMix)
    expect(songById(songs[1].id)).not.toHaveProperty('libraryMix')
    expect(restored.stems).toEqual(include ? stems : undefined)
    for (const part of ['vocals', 'instrumental'] as const)
      expect(recorded.includes(stemKey(stems, part))).toBe(include)
    expect(recorded.includes(stemKey(stems, 'harmony'))).toBe(include && method !== 'lite')
    expect(recorded.filter((key) => key.endsWith('.flac') && key.startsWith(stems.id))).toHaveLength(
      include ? (method === 'lite' ? 2 : 3) : 0,
    )
  })
  it('取回分轨只写入已保存的 FLAC 字节，不重新编码或改写曲库', async () => {
    const { songs } = await backupFixture(true, practice, 'compare')
    const track = songs[0]
    for (const [part, marker] of [
      ['vocals', 1],
      ['instrumental', 2],
      ['harmony', 3],
    ] as const) {
      invoke.mockClear()
      expect(await exportStem(track, part)).toBe(true)
      expect(invoke.mock.calls.map(([name]) => name)).toEqual([
        'music_info',
        'music_read',
        'music_archive_begin',
        'music_archive_append',
        'music_archive_close',
      ])
      expect(invoke.mock.calls[1][1].key).toBe(stemKey(track.stems!, part))
      expect(invoke.mock.calls[3][1]).toEqual(sampleFlac(marker))
      expect(invoke.mock.calls[4][1].save).toBe(true)
    }
    invoke.mockClear()
    await expect(exportStem({ ...track, stems: undefined }, 'vocals')).rejects.toThrow()
    expect(invoke).not.toHaveBeenCalled()
  })

  it('仅三轨可记录完整且有效的逐轨选择，拒绝在备份中夹带备选文件', async () => {
    const { songs, archive, recorded } = await backupFixture(true, practice, 'compare')
    const song = songs[0]
    const stems = song.stems!
    const valid = stems.choices!
    for (const choices of [
      null,
      { vocals: 'hq', instrumental: 'karaoke' },
      { ...valid, harmony: 'trio' },
      { ...valid, instrumental: false },
      { ...valid, alternate: 'other.flac' },
    ]) {
      expect(() => validateIndex({ ...song, stems: { ...stems, choices } } as Song)).toThrow()
    }
    expect(() =>
      validateIndex({ ...song, stems: { ...stems, engine: 'hq', harmonyBytes: undefined } }),
    ).toThrow()
    const invalid = { ...song, stems: { ...stems, engine: 'compare' } }
    expect(() => validateIndex(invalid as Song)).toThrow()
    const embedded = { ...song, stems: { ...stems, alternate: stems } }
    expect(() => validateIndex(embedded)).toThrow()
    const length = new DataView(archive.buffer).getUint32(76, true)
    const header = JSON.parse(new TextDecoder().decode(archive.subarray(80, 80 + length)))
    header.song.stems.choices.vocals = '??'
    const encoded = bytesOf(header)
    expect(encoded.length).toBe(length)
    archive.set(encoded, 80)
    archive.set(new TextEncoder().encode(await musicDigest(encoded)), 12)
    await expect(importMusic()).rejects.toThrow()
    expect(recorded).toEqual([])
    expect(musicIndex.value).toEqual([])
  })
  it('三轨索引必须记录有效的和声长度，双轨不能夹带和声', async () => {
    const { songs } = await backupFixture(true, practice, 'trio')
    const song = songs[0]
    const stems = song.stems!
    for (const harmonyBytes of [undefined, 42, 123.5, 128 * block + 1]) {
      expect(() => validateIndex({ ...song, stems: { ...stems, harmonyBytes } })).toThrow()
    }
    expect(() => validateIndex({ ...song, stems: { ...stems, engine: 'hq' } })).toThrow()
  })
  it('备份的和声损坏时拒绝整份导入，不单独写入主唱或伴奏', async () => {
    const { archive, songs, recorded } = await backupFixture(true, practice, 'trio')
    const header = new DataView(archive.buffer).getUint32(76, true)
    const stems = songs[0].stems!
    const offset = 80 + header + songs[0].bytes + stems.vocalsBytes + stems.instrumentalBytes
    expect(new TextDecoder().decode(archive.subarray(offset, offset + 4))).toBe('fLaC')
    archive[offset + stems.harmonyBytes! - 1] ^= 1
    await expect(importMusic()).rejects.toThrow()
    expect(recorded).toEqual([])
    expect(musicIndex.value).toEqual([])
  })
  it('备份的伴奏损坏时拒绝整份导入，不遗留孤立的人声', async () => {
    const { archive, songs, recorded } = await backupFixture(true, practice, 'lite')
    const header = new DataView(archive.buffer).getUint32(76, true)
    const pair = songs[0].stems!
    const offset = 80 + header + songs[0].bytes + pair.vocalsBytes
    expect(new TextDecoder().decode(archive.subarray(offset, offset + 4))).toBe('fLaC')
    archive[offset + pair.instrumentalBytes - 1] ^= 1
    await expect(importMusic()).rejects.toThrow()
    expect(recorded).toEqual([])
    expect(musicIndex.value).toEqual([])
  })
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
