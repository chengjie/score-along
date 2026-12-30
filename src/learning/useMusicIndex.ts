import { computed, onMounted, shallowRef } from 'vue'

export type MusicTarget = { id: string; version?: string; original?: boolean }

// Open the song index only when searching or looking up a score's source.
// This keeps the analysis modules out of the initial score library bundle.
export function useMusicIndex(enabled = true) {
  const index = shallowRef<typeof import('./musicLibrary').musicIndex>()
  onMounted(async () => {
    if (!enabled) return
    try {
      const music = await import('./musicLibrary')
      await music.loadMusic()
      index.value = music.musicIndex
    } catch {
      // Scores and commands must remain usable when the music library is unavailable.
    }
  })
  return computed(() => index.value?.value.filter((song) => !song.removed) ?? [])
}

// Remove just this sheet's link, including on songs that may later be restored.
export async function unlinkMusicSheet(sheetId: string) {
  const { loadMusic, musicIndex, changeSong } = await import('./musicLibrary')
  await loadMusic()
  for (const song of musicIndex.value) {
    if (!song.links.some((link) => link.id === sheetId)) continue
    await changeSong(song.id, (current) => {
      current.links = current.links.filter((link) => link.id !== sheetId)
    })
  }
}
