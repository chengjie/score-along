import { beforeEach, describe, expect, it, vi } from 'vitest'
import { signatureFor } from '../src/learning/musicAudio'
import type { Options, Song, SongSession } from '../src/learning/musicTypes'

// Model the transaction boundary: after a restart only successfully written
// snapshots and assets are visible. Use the real hash, signatures, validation,
// result serialization and queue. No real audio, database or model is opened.
const storage = vi.hoisted(() => ({
  musicList: vi.fn(),
  musicInsert: vi.fn(),
  musicWrite: vi.fn(),
  musicRead: vi.fn(),
  musicFree: vi.fn(),
  musicPurge: vi.fn(),
}))
const media = vi.hoisted(() => ({
  probeDuration: vi.fn(),
  decodeMusic: vi.fn(),
  engineFor: vi.fn(),
  analyzeSong: vi.fn(),
}))
vi.mock('../src/learning/musicStore', () => storage)
vi.mock('../src/learning/musicAudio', async (original) => ({
  ...(await original<typeof import('../src/learning/musicAudio')>()),
  ...media,
}))

type Library = typeof import('../src/learning/musicLibrary')
const options: Options = { mode: 'mix', method: 'auto', a4: 440 }
it('仅完整增强混音使用新版缓存签名，轻量与干声复用原签名', async () => {
  expect(await signatureFor('native', options)).toMatch(/^melody-5\/mix\/440\/native\/[0-9a-f]{64}$/)
  expect(await signatureFor('native', { ...options, mode: 'dry' })).toMatch(
    /^melody-4\/dry\/440\/native\//,
  )
  expect(await signatureFor('lite', options)).toBe('melody-4/mix/440/lite/local')
})
const tracks = new Map<string, Song>()
const assets = new Map<string, Uint8Array>()
let library: Library
let modelsAvailable: boolean

const file = (n: number, name = 'example.flac') =>
  new File([new Uint8Array([n, 0, 5])], name, { type: 'audio/flac' })
const add = async (n: number) => (await library.addMusic(file(n))).song.id
const song = (id: string) => library.songById(id)!
const idle = () =>
  vi.waitFor(() => expect(library.musicActivity.value).toBeUndefined(), { interval: 2 })
async function run(id: string, settings = options, force = false) {
  const reused = await library.enqueueMusic(id, settings, force)
  await idle()
  return reused
}

function session(): SongSession {
  const note = { midi: 64, start: 0.05, end: 0.7, risk: 'check' as const }
  const active: SongSession['active'] = {
    notes: [note],
    baseline: [{ ...note }],
    draft: { ...note },
    standard: false,
    index: 0,
    undo: [],
    position: 0.05,
    highOnly: false,
    timing: { bpm: 80, meter: '4/4', downbeat: 0, fifths: 0 },
  }
  return { active, other: structuredClone(active), originalMode: false, detail: 'fixture' }
}

async function analyze(_audio: AudioBuffer, settings: Options) {
  const engine = await media.engineFor(settings)
  return { engine, signature: await signatureFor(engine, settings), session: session(), leadRate: 0 }
}

// Hold one job inside the simulated media engine. Its eventual result also
// exercises cancellation when a native job completes after a stop request.
function holdNextAnalysis() {
  let release!: () => void
  const ready = new Promise<void>((resolve) => {
    release = resolve
  })
  let started!: (signal: AbortSignal) => void
  const running = new Promise<AbortSignal>((resolve) => {
    started = resolve
  })
  media.analyzeSong.mockImplementationOnce(
    async (audio: AudioBuffer, settings: Options, signal: AbortSignal) => {
      started(signal)
      await ready
      return analyze(audio, settings)
    },
  )
  return { release, running }
}

async function restart() {
  vi.resetModules()
  library = await import('../src/learning/musicLibrary')
  await library.loadMusic()
}

function persist(song: Song, files: Record<string, Uint8Array> = {}, remove: string[] = []) {
  tracks.set(song.id, structuredClone(song))
  for (const [key, data] of Object.entries(files)) assets.set(song.id + key, data.slice())
  for (const key of remove) assets.delete(song.id + key)
}

beforeEach(async () => {
  tracks.clear()
  assets.clear()
  vi.resetAllMocks()
  modelsAvailable = false
  storage.musicList.mockImplementation(async () => structuredClone([...tracks.values()]))
  storage.musicRead.mockImplementation(async (id: string, key: string) => assets.get(id + key)!.slice())
  storage.musicWrite.mockImplementation(persist)
  storage.musicInsert.mockImplementation((song: Song, files: Record<string, Uint8Array>) => {
    if (tracks.has(song.id)) return false
    persist(song, files)
    return true
  })
  storage.musicFree.mockResolvedValue(1024 ** 3)
  media.probeDuration.mockResolvedValue(1)
  media.decodeMusic.mockImplementation(async (bytes: Uint8Array) => ({ duration: 1, marker: bytes[0] }))
  media.engineFor.mockImplementation(async (o: Options) =>
    modelsAvailable && o.method === 'auto' ? 'native' : 'lite',
  )
  media.analyzeSong.mockImplementation(analyze)
  await restart()
})

describe('音乐库入库与索引恢复', () => {
  it('同名不同内容分别保留，改名重导和恢复回收站不复制原音', async () => {
    const [first, second] = await Promise.all([add(1), add(2)])
    expect(first).not.toBe(second)
    expect(library.musicIndex.value.map((s) => s.title)).toEqual(['example', 'example'])
    const renamed = await library.addMusic(file(1, 'changed.flac'))
    expect(renamed).toEqual({ song: song(first), duplicate: true })
    await library.trashSong(first)
    expect(song(first).removed).toBeGreaterThan(0)
    expect((await library.addMusic(file(1))).duplicate).toBe(true)
    expect(song(first).removed).toBeUndefined()
    expect(media.probeDuration).toHaveBeenCalledTimes(2)
    expect(storage.musicInsert).toHaveBeenCalledTimes(2)
    expect(assets.size).toBe(2)
  })

  it('空间不足在解码前停止，释放空间后并发导入同一内容只写入一次', async () => {
    storage.musicFree.mockResolvedValueOnce(1024 ** 2 + file(1).size - 1)
    await expect(add(1)).rejects.toThrow()
    expect(media.probeDuration).not.toHaveBeenCalled()
    expect(storage.musicInsert).not.toHaveBeenCalled()
    expect(library.musicIndex.value).toHaveLength(0)
    storage.musicFree.mockResolvedValueOnce(1024 ** 2 + file(1).size)
    const pair = await Promise.all([library.addMusic(file(1)), library.addMusic(file(1, 'new.flac'))])
    expect(pair.filter((p) => p.duplicate)).toHaveLength(1)
    expect(storage.musicInsert).toHaveBeenCalledTimes(1)
    expect(library.musicIndex.value).toHaveLength(1)
  })

  it('首次加载失败可以重试，多个调用共享一次成功读取', async () => {
    const id = await add(1)
    storage.musicList.mockClear().mockRejectedValueOnce(Error('read failed'))
    await expect(restart()).rejects.toThrow('read failed')
    await Promise.all([library.loadMusic(), library.loadMusic()])
    expect(storage.musicList).toHaveBeenCalledTimes(2)
    expect(song(id).filename).toBe('example.flac')
    expect(storage.musicRead).not.toHaveBeenCalled()
  })
})

describe('本地分析队列', () => {
  it.each(['running', 'queued'] as const)(
    '重启后隔离未完成的分轨任务（%s），其他分析可继续，取消和改名不丢失旧结果',
    async (state) => {
      const a = await add(1)
      const b = await add(2)
      const metadata: Pick<Song, 'practice' | 'libraryMix' | 'stems'> = {
        practice: { lrc: '[00:01.00]测试', offset: -0.3, backingVolume: 0.75 },
        libraryMix: { vocalVolume: 0, backingVolume: 1, harmonyVolume: 0.3 },
        stems: {
          id: crypto.randomUUID(),
          created: 5,
          engine: 'trio',
          frames: 44100,
          vocalsBytes: 512,
          harmonyBytes: 513,
          instrumentalBytes: 514,
          choices: { vocals: 'hq', harmony: 'karaoke', instrumental: 'hq' },
        },
      }
      Object.assign(tracks.get(a)!, structuredClone(metadata), {
        job: { separation: 'compare', state, order: 1 },
      })
      await restart()
      expect(song(a).job).toMatchObject({ separation: 'compare', state: 'interrupted' })
      expect(library.queuePaused.value).toBe(false)
      await expect(library.enqueueMusic(a, options, true)).rejects.toThrow()
      await run(b)
      expect(media.analyzeSong.mock.calls.map(([audio]) => audio.marker)).toEqual([2])
      await library.cancelMusic(a)
      await library.changeSong(a, (s) => {
        s.title = '改名'
      })
      await restart()
      expect(song(a)).toMatchObject({ ...metadata, title: '改名' })
      expect(song(a).job).toBeUndefined()
    },
  )

  it('同一毫秒入队也按入队顺序运行', async () => {
    const [first, second] = await Promise.all([add(1), add(2)])
    library.queuePaused.value = true
    const now = vi.spyOn(Date, 'now').mockReturnValue(123456789)
    try {
      await library.enqueueMusic(first, options)
      await library.enqueueMusic(second, options)
    } finally {
      now.mockRestore()
    }
    library.resumeQueue()
    await idle()
    expect(media.analyzeSong.mock.calls.map(([audio]) => audio.marker)).toEqual([1, 2])
  })

  it('重启标记中断并暂停排队，调优先级后一次只运行一首，暂停不打断当前首', async () => {
    const [a, b, c] = await Promise.all([add(1), add(2), add(3)])
    library.queuePaused.value = true
    for (const id of [a, b, c]) await library.enqueueMusic(id, options)
    tracks.get(a)!.job!.state = 'running'
    await restart()
    expect(song(a).job?.state).toBe('interrupted')
    expect(library.queuePaused.value).toBe(true)
    expect(media.analyzeSong).not.toHaveBeenCalled()
    await library.prioritize(c)
    expect(song(c).job!.order).toBeLessThan(song(b).job!.order)
    const gate = holdNextAnalysis()
    library.resumeQueue()
    await gate.running
    expect(library.musicActivity.value?.id).toBe(c)
    expect(song(c).job?.state).toBe('running')
    expect(song(b).job?.state).toBe('queued')
    await library.enqueueMusic(c, options, true)
    library.queuePaused.value = true
    gate.release()
    await idle()
    expect(song(c).versions).toHaveLength(1)
    expect(song(b).job?.state).toBe('queued')
    expect(media.analyzeSong).toHaveBeenCalledTimes(1)
    library.resumeQueue()
    await idle()
    expect(song(a).job?.state).toBe('interrupted')
    await run(a)
    expect(media.analyzeSong.mock.calls.map(([audio]) => audio.marker)).toEqual([3, 2, 1])
    expect(library.musicIndex.value.every((s) => !s.job && s.versions.length === 1)).toBe(true)
  })

  it('失败后可重试，按实际引擎、输入类型和标准音复用，强制重算保留当前版本', async () => {
    const id = await add(1)
    media.analyzeSong.mockRejectedValueOnce(Error('decode error'))
    await run(id)
    expect(song(id).job).toMatchObject({ state: 'failed', error: 'decode error' })
    expect(song(id).versions).toHaveLength(0)
    await run(id)
    const first = song(id).current!
    expect(song(id).job).toBeUndefined()
    expect(await run(id, { ...options, method: 'lite' })).toBe(first)
    expect(media.analyzeSong).toHaveBeenCalledTimes(2)
    modelsAvailable = true
    expect(await run(id)).toBeUndefined()
    const native = song(id).versions[0]
    expect(native.engine).toBe('native')
    expect(await run(id)).toBe(native.id)
    await run(id, { ...options, a4: 442 })
    await run(id, { ...options, mode: 'dry' })
    expect(new Set(song(id).versions.map((v) => v.signature)).size).toBe(4)
    await run(id, options, true)
    expect(song(id).versions).toHaveLength(5)
    expect(song(id).current).toBe(first)
    expect(song(id).versions[0].signature).toBe(native.signature)
    expect(song(id).versions[0].id).not.toBe(native.id)
  })

  it('取消排队与正在运行的任务，丢弃迟到结果并保留旧版，下一首正常运行', async () => {
    const [a, b, c] = await Promise.all([add(1), add(2), add(3)])
    await run(a)
    const previous = song(a).versions
    const gate = holdNextAnalysis()
    await library.enqueueMusic(a, options, true)
    const signal = await gate.running
    await library.enqueueMusic(b, options)
    await library.enqueueMusic(c, options)
    await library.cancelMusic(b)
    await library.cancelMusic(a)
    expect(signal.aborted).toBe(true)
    gate.release()
    await idle()
    expect(song(a).versions).toEqual(previous)
    expect(song(b).versions).toHaveLength(0)
    expect(song(c).versions).toHaveLength(1)
    expect(library.musicIndex.value.every((s) => !s.job)).toBe(true)
    expect(media.analyzeSong.mock.calls.map(([audio]) => audio.marker)).toEqual([1, 1, 3])
  })
})

describe('核对和后台分析的并发保存', () => {
  it('结果和失败标志都写入失败时暂停，内存保留可重试状态和上一版', async () => {
    const id = await add(1)
    await run(id)
    const first = song(id).current
    const gate = holdNextAnalysis()
    await library.enqueueMusic(id, options, true)
    await gate.running
    storage.musicWrite
      .mockRejectedValueOnce(Error('disk full'))
      .mockRejectedValueOnce(Error('disk full'))
    gate.release()
    await idle()
    expect(library.queuePaused.value).toBe(true)
    expect(library.libraryFailure.value).toBe('disk full')
    expect(song(id).job?.state).toBe('failed')
    expect(song(id).current).toBe(first)
    expect(song(id).versions).toHaveLength(1)
    await library.enqueueMusic(id, options, true)
    expect(song(id).job?.state).toBe('queued')
    library.resumeQueue()
    await idle()
    await restart()
    expect(song(id).versions).toHaveLength(2)
    expect(song(id).current).toBe(first)
    expect(song(id).job).toBeUndefined()
  })

  it('失败写入不污染旧版，重试与重命名、后台新版合并，重启可读且不重新分析', async () => {
    const id = await add(1)
    await run(id)
    const version = song(id).versions[0]
    const edit = await library.readSession(song(id), version)
    edit.active.notes[0].reviewed = true
    edit.active.position = 0.42
    const gate = holdNextAnalysis()
    await library.enqueueMusic(id, options, true)
    await gate.running
    storage.musicWrite.mockRejectedValueOnce(Error('disk full'))
    const failed = library.saveSession(id, version.id, edit)
    const rename = library.changeSong(id, (s) => {
      s.title = 'renamed'
    })
    expect(library.musicWriting.value).toBe(true)
    await expect(failed).rejects.toThrow('disk full')
    await rename
    expect(library.musicWriting.value).toBe(false)
    expect(song(id).versions[0]).toEqual(version)
    expect((await library.readSession(song(id), version)).active.notes[0].reviewed).toBeUndefined()
    const retry = library.saveSession(id, version.id, edit)
    edit.active.position = 0.9
    const favorite = library.changeSong(id, (s) => {
      s.favorite = true
    })
    gate.release()
    await Promise.all([retry, favorite])
    await idle()
    await restart()
    expect(song(id)).toMatchObject({ title: 'renamed', favorite: true, current: version.id })
    expect(song(id).versions).toHaveLength(2)
    const saved = song(id).versions.find((v) => v.id === version.id)!
    expect(saved).toMatchObject({ reviewed: 1, pending: 0, position: 0.42 })
    const restored = await library.readSession(song(id), saved)
    expect(restored.active.position).toBe(0.42)
    expect(restored.active.notes[0].reviewed).toBe(true)
    expect(restored.other!.notes[0].reviewed).toBeUndefined()
    expect(media.analyzeSong).toHaveBeenCalledTimes(2)
  })

  it('候选版本落盘失败后仍可读原版并重试', async () => {
    const id = await add(1)
    await run(id)
    const first = song(id).current
    const gate = holdNextAnalysis()
    await library.enqueueMusic(id, options, true)
    await gate.running
    storage.musicWrite.mockRejectedValueOnce(Error('storage unavailable'))
    gate.release()
    await idle()
    expect(song(id).job).toMatchObject({ state: 'failed', error: 'storage unavailable' })
    expect(song(id).versions).toHaveLength(1)
    expect((await library.readSession(song(id), song(id).versions[0])).active.notes).toHaveLength(1)
    await run(id, options, true)
    expect(song(id).current).toBe(first)
    expect(song(id).versions).toHaveLength(2)
    expect(song(id).job).toBeUndefined()
  })
})
