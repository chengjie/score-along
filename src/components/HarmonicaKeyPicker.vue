<script setup lang="ts">
import { computed } from 'vue'
import { ChevronDown } from '@lucide/vue'
import type { HarmonicaTuning, harmonicaKey } from '../learning/harmonicaPractice'
import { maxHarmonicaTranspose } from '../learning/harmonicaShift'

const props = defineProps<{ tonic: ReturnType<typeof harmonicaKey>; disabled: boolean }>()
const tuning = defineModel<HarmonicaTuning>({ required: true })
const modes = { c: 'C 调演奏', original: '原调演奏', custom: '自定义移调' }
const mode = computed({
  get: () => tuning.value.mode,
  set: (mode: HarmonicaTuning['mode']) => (tuning.value = { ...tuning.value, mode }),
})
const summary = computed(
  () => '中音 1 · 谱面 ' + props.tonic.written + ' → 口琴实奏 ' + props.tonic.sounding,
)
function transpose(event: Event) {
  const input = event.target as HTMLInputElement
  const semitones = input.valueAsNumber
  if (input.validity.valid && Number.isInteger(semitones)) {
    if (semitones !== tuning.value.semitones) tuning.value = { mode: 'custom', semitones }
  } else if (event.type === 'blur') input.value = String(tuning.value.semitones)
}
</script>

<template>
  <div class="harp-key" :class="{ custom: mode === 'custom' }">
    <label class="key-mode" :title="summary + '。仅调整口琴指法、示范和评分，保留原谱。'">
      <span aria-hidden="true" class="full">{{ modes[mode] }}</span>
      <span aria-hidden="true" class="compact">{{
        mode === 'c' ? 'C 调' : mode === 'original' ? '原调' : '移调'
      }}</span>
      <ChevronDown :size="14" aria-hidden="true" />
      <select v-model="mode" :disabled="disabled" aria-label="口琴演奏调性" :aria-description="summary">
        <option v-for="(name, key) in modes" :key="key" :value="key">{{ name }}</option>
      </select>
    </label>
    <label
      v-if="mode === 'custom'"
      class="transpose"
      :title="summary + '。相对原调演奏，正数升高，负数降低。'"
    >
      <input
        type="number"
        aria-label="口琴移调半音"
        aria-description="相对原调演奏，正数升高，负数降低"
        :disabled="disabled"
        :min="-maxHarmonicaTranspose"
        :max="maxHarmonicaTranspose"
        :value="tuning.semitones"
        @input="transpose"
        @blur="transpose"
        @keydown.enter="($event.target as HTMLInputElement).blur()"
      />
      <span>半音</span>
    </label>
  </div>
</template>

<style scoped>
.harp-key,
.harp-key label {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
  margin: 0;
}
.harp-key label {
  position: relative;
  height: var(--control-height);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 9px;
  padding: 0 8px;
  font-size: 13px;
  font-weight: 550;
  color: var(--ink);
  white-space: nowrap;
}
.harp-key .key-mode {
  color: var(--green);
  background: var(--sea);
  border-color: color-mix(in srgb, var(--accent) 30%, transparent);
}
.harp-key label:focus-within {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.harp-key:has(select:disabled) {
  opacity: 0.65;
}
.key-mode select {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}
.harp-key .transpose {
  padding-left: 2px;
  gap: 0;
  font-size: 12px;
  color: var(--muted);
}
.transpose input {
  font: inherit;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  width: 52px;
  height: 100%;
  padding: 0 3px;
  margin: 0;
  background: transparent;
  color: var(--ink);
  border: 0;
  box-shadow: none;
  outline: 0;
}
.compact {
  display: none;
}
@container stand (max-width: 930px) {
  .full {
    display: none;
  }
  .compact {
    display: inline;
  }
  .harp-key label {
    padding-inline: 5px;
    gap: 2px;
  }
}
</style>
