import { beforeEach, expect, it, vi } from 'vitest'
import { changeSong, loadMusic, musicIndex, songById, type Song } from '../src/learning/musicLibrary'
import { unlinkMusicSheet } from '../src/learning/useMusicIndex'
import { musicWrite } from '../src/learning/musicStore'

// Leave the actual app data and audio files untouched.
vi.mock('../src/learning/musicStore', () => ({
  musicList: async () => [],
  musicWrite: vi.fn(),
}))

function song(id: string, links: string[], removed?: number): Song {
  return {
    schema: 1,
    id: id.repeat(64),
    filename: 'tone.wav',
    original: 'original.wav',
    type: 'audio/wav',
    bytes: 1000,
    duration: 1,
    title: 'tone',
    artist: '',
    tags: [],
    favorite: false,
    created: 1,
    opened: 0,
    removed,
    versions: [],
    links: links.map((id) => ({ id, version: '', original: false })),
  }
}

beforeEach(async () => {
  await loadMusic()
  musicIndex.value = [song('a', ['one', 'two']), song('b', ['one'], 2), song('c', ['two'])]
  vi.mocked(musicWrite).mockReset()
})

it('removes just the deleted score link, including on songs in Recently Deleted', async () => {
  const [first, removed, unrelated] = musicIndex.value
  await Promise.all([
    changeSong(first.id, (s) => {
      s.title = 'renamed'
    }),
    unlinkMusicSheet('one'),
  ])
  expect(songById(first.id)).toEqual({ ...first, title: 'renamed', links: [first.links[1]] })
  expect(songById(removed.id)).toEqual({ ...removed, links: [] })
  expect(songById(unrelated.id)).toBe(unrelated)
  const writes = vi.mocked(musicWrite).mock.calls
  expect(writes).toHaveLength(3)
  expect(writes.every(([, files, remove]) => !files && !remove)).toBe(true)
  await unlinkMusicSheet('one')
  expect(musicWrite).toHaveBeenCalledTimes(3)
})

it('keeps the original link until its update has been persisted', async () => {
  const before = musicIndex.value
  vi.mocked(musicWrite).mockRejectedValueOnce(new Error('out of space'))
  await expect(unlinkMusicSheet('one')).rejects.toThrow('out of space')
  expect(musicIndex.value).toBe(before)
})
