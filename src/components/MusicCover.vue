<script setup lang="ts">
import type { Song } from '../learning/musicTypes'
defineProps<{ song: Song; large?: boolean }>()
</script>
<template>
  <span
    class="album-art"
    :class="{ large }"
    :style="{ '--h': parseInt(song.id.slice(0, 4), 16) % 360 }"
  >
    <img v-if="song.cover" :src="song.cover" alt="" /><i v-else></i>
  </span>
</template>
<style scoped>
.album-art {
  width: 42px;
  height: 42px;
  flex: none;
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: 8px;
  background: linear-gradient(144deg, hsl(var(--h), 50%, 83%), hsl(calc(var(--h) + 28), 46%, 42%));
  box-shadow: inset 0 0 0 1px #2221;
}
.album-art.large {
  width: 82px;
  height: 82px;
  border-radius: 12px;
  box-shadow: 0 5px 16px #1b102522;
}
img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
i {
  width: 78%;
  height: 78%;
  border-radius: 50%;
  background:
    radial-gradient(circle, #fff 4%, hsl(var(--h), 60%, 66%) 5% 24%, transparent 25%),
    repeating-radial-gradient(#fff2 0 1px, transparent 1px 3px),
    conic-gradient(#181522, #525063, #191724, #282438, #514c65, #181522);
  box-shadow: 1px 2px 3px #19142166;
}
</style>
