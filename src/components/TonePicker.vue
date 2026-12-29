<script setup lang="ts">
import { tr, uiLabel } from '../i18n'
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
    <AudioLines :size="16" aria-hidden="true" />{{ tr('metronomeTool.tone') }}
    <select
      :aria-label="tr('tonePanel.previewSound')"
      :disabled="disabled"
      :value="toneChoice"
      @change="change"
    >
      <option value="auto">
        {{ tr('tonePicker.auto', { v0: uiLabel(toneLabels[resolveTone('auto', instrument)]) }) }}
      </option>
      <option v-for="(name, id) in toneLabels" :key="id" :value="id">{{ uiLabel(name) }}</option>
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
  border-radius: var(--control-radius);
  border: 1px solid var(--line);
  background: var(--field);
  color: var(--muted);
  font-size: 13px;
  white-space: nowrap;
}
.tone-picker select {
  appearance: none;
  -webkit-appearance: none;
  outline: none;
  padding: 0 28px 0 3px;
  height: 100%;
  color: var(--ink);
  font-weight: 600;
  border-radius: var(--control-radius);
}
.tone-picker svg:last-child {
  position: absolute;
  right: 10px;
  pointer-events: none;
}
.tone-picker:focus-within {
  outline: var(--focus);
  outline-offset: 2px;
}
.tone-picker:hover {
  border-color: var(--green);
}
</style>
