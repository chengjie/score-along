<script setup lang="ts">
import { AudioLines, ChevronDown } from '@lucide/vue'
import { toneChoice } from '../tonePreference'
import { resolveTone, toneLabels, readTone } from '../tones'
defineProps<{ instrument: string; disabled?: boolean }>()
const emit = defineEmits<{ pick: [] }>()
function change(event: Event) {
  toneChoice.value = readTone((event.target as HTMLSelectElement).value)
  emit('pick')
}
</script>
<template>
  <label class="tone-picker">
    <AudioLines :size="16" aria-hidden="true" />音色
    <select aria-label="试听音色" :disabled="disabled" :value="toneChoice" @change="change">
      <option value="auto">自动 · {{ toneLabels[resolveTone('auto', instrument)] }}</option>
      <option v-for="(name, id) in toneLabels" :key="id" :value="id">{{ name }}</option>
    </select>
    <ChevronDown :size="14" aria-hidden="true" />
  </label>
</template>
<style scoped>
.tone-picker {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding-left: 12px;
  height: 36px;
  border-radius: 18px;
  border: 1px solid #cfddd4;
  background: #fff;
  color: #446659;
  font-size: 13px;
  white-space: nowrap;
}
.tone-picker select {
  appearance: none;
  -webkit-appearance: none;
  outline: none;
  padding: 0 28px 0 3px;
  height: 100%;
  color: #174c41;
  font-weight: 600;
  border-radius: 18px;
}
.tone-picker svg:last-child {
  position: absolute;
  right: 10px;
  pointer-events: none;
}
.tone-picker:focus-within {
  outline: 3px solid #da9b47;
}
.tone-picker:hover {
  border-color: var(--green);
}
</style>
