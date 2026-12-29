<script setup lang="ts">
import { tr } from '../i18n'
import { ref } from 'vue'
import { FileUp } from '@lucide/vue'

defineOptions({ inheritAttrs: false })
defineProps<{ label: string; filename?: string }>()
const emit = defineEmits<{ change: [event: Event] }>()
const input = ref<HTMLInputElement>()
const chosen = ref('')
function choose(event: Event) {
  const files = input.value?.files
  chosen.value = files?.length
    ? files.length > 1
      ? tr('earTraining.selected') + files.length + tr('filePicker.files')
      : files[0].name
    : ''
  emit('change', event)
  if (!input.value?.value) chosen.value = ''
}
defineExpose({ focus: () => input.value?.focus() })
</script>

<template>
  <span class="file-picker" :title="(filename ?? chosen) || label">
    <FileUp :size="16" aria-hidden="true" />
    <span>{{ (filename ?? chosen) || label }}</span>
    <input ref="input" type="file" :aria-label="label" v-bind="$attrs" @change="choose" />
  </span>
</template>

<style scoped>
.file-picker {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: var(--control-height);
  min-width: 0;
  max-width: min(100%, 240px);
  padding: 0 12px;
  color: var(--green);
  font-size: 13px;
  font-weight: 560;
  background: var(--field);
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
  box-shadow: var(--shadow-sm);
  overflow: hidden;
}
.file-picker span {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.file-picker input[type='file'] {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}
input:enabled::file-selector-button {
  cursor: pointer;
}
.file-picker:has(:disabled) {
  opacity: 0.5;
}
.file-picker:hover:has(:enabled) {
  background: var(--sea);
  border-color: var(--accent);
}
.file-picker:focus-within {
  outline: var(--focus);
  outline-offset: 2px;
}
</style>
