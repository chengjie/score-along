import { computed, ref, watch } from 'vue'
import { readDisplay, readLyrics, readingKey, storeDisplay } from './reading'
import { layersFor, type ScoreInstrument } from './scoreGuide'

// Bind only practice readers. Embedded scores (theory, print and vocal
// tracking) never read or write the practice workspace's layer choices.
export function useScoreDisplay(
  source: () => ScoreInstrument | undefined,
  isolated = false,
  secondary = false,
) {
  const lines = ref([true, !isolated])
  const lyrics = ref(true)
  const zoom = ref(100)
  const instrument = computed(source)
  const extra = computed(() => instrument.value && layersFor[instrument.value])
  const names = computed(() => (extra.value ? ['五线谱', '简谱', extra.value[0]] : ['五线谱', '简谱']))
  const storage = instrument.value ? localStorage : undefined
  let loading = false
  watch(
    instrument,
    (i) => {
      if (!i || !storage) return
      const raw = storage.getItem(readingKey)
      const config = readDisplay(raw, i)
      loading = true
      lines.value = config.lines
      zoom.value = config.zoom
      lyrics.value = readLyrics(raw)
      loading = false
    },
    { immediate: true, flush: 'sync' },
  )
  watch(
    [lines, zoom, lyrics],
    () => {
      if (loading || secondary || !instrument.value || !storage) return
      try {
        const display = { lines: lines.value, zoom: zoom.value }
        const data = storeDisplay(storage.getItem(readingKey), instrument.value, display, lyrics.value)
        storage.setItem(readingKey, data)
      } catch {
        /* Keep the current screen usable if persistence is unavailable. */
      }
    },
    { deep: true, flush: 'sync' },
  )
  return { lines, zoom, names, lyrics, tip: computed(() => extra.value?.[1]) }
}
