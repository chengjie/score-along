<script setup lang="ts">
import { computed } from 'vue'
import { Disc3 } from '@lucide/vue'
import { tr } from '../i18n'
import { useMusicIndex, type MusicTarget } from '../learning/useMusicIndex'

const props = defineProps<{ sheetId: string; disabled?: boolean }>()
defineEmits<{ music: [target: MusicTarget] }>()
const songs = useMusicIndex()
const source = computed(() => {
  for (const song of songs.value) {
    const link = song.links.find((link) => link.id === props.sheetId)
    if (link) {
      // A manual link made before analysis should resume the song's current mode.
      const target: MusicTarget = link.version
        ? { id: song.id, version: link.version, original: link.original }
        : { id: song.id }
      return { target, name: tr('musicNav.source', { v0: song.title || song.filename }) }
    }
  }
})
</script>

<template>
  <button
    v-if="source"
    type="button"
    class="link"
    :disabled="disabled"
    :title="source.name"
    @click="$emit('music', source.target)"
  >
    <Disc3 :size="16" /><span>{{ source.name }}</span>
  </button>
</template>

<style scoped>
button {
  min-width: 0;
  max-width: 100%;
  justify-content: flex-start;
}
span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
