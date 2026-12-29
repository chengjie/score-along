<script setup lang="ts">
import { tr } from '../i18n'
import { computed } from 'vue'
import { ChevronDown } from '@lucide/vue'
import type { HarmonicaTuning, harmonicaKey } from '../learning/harmonicaPractice'
import { maxHarmonicaTranspose } from '../learning/harmonicaShift'

const props = defineProps<{ tonic: ReturnType<typeof harmonicaKey>; disabled: boolean }>()
const tuning = defineModel<HarmonicaTuning>({ required: true })
const modes = computed(() => ({
  c: tr('harmonicaKeyPicker.playInC'),
  original: tr('harmonicaKeyPicker.originalKey'),
  custom: tr('harmonicaKeyPicker.customShift'),
}))
const mode = computed({
  get: () => tuning.value.mode,
  set: (mode: HarmonicaTuning['mode']) => (tuning.value = { ...tuning.value, mode }),
})
const summary = computed(
  () =>
    tr('harmonicaKeyPicker.middle1Written') +
    props.tonic.written +
    tr('harmonicaKeyPicker.harmonica') +
    props.tonic.sounding,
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
    <label
      class="key-mode"
      :title="summary + tr('harmonicaKeyPicker.onlyHarmonicaFingeringsTheGuideAnd')"
    >
      <span aria-hidden="true" class="full">{{ modes[mode] }}</span>
      <span aria-hidden="true" class="compact">{{
        mode === 'c'
          ? tr('harmonicaKeyPicker.keyOfC')
          : mode === 'original'
            ? tr('harmonicaKeyPicker.original')
            : tr('common.transpose')
      }}</span>
      <ChevronDown :size="14" aria-hidden="true" />
      <select
        v-model="mode"
        :disabled="disabled"
        :aria-label="tr('harmonicaKeyPicker.harmonicaKey')"
        :aria-description="summary"
      >
        <option v-for="(name, key) in modes" :key="key" :value="key">{{ name }}</option>
      </select>
    </label>
    <label
      v-if="mode === 'custom'"
      class="transpose"
      :title="summary + tr('harmonicaKeyPicker.positiveValuesRaiseTheOriginalPitch')"
    >
      <input
        type="number"
        :aria-label="tr('harmonicaKeyPicker.harmonicaTranspositionInSemitones')"
        :aria-description="tr('harmonicaKeyPicker.relativeToTheOriginalKeyPositive')"
        :disabled="disabled"
        :min="-maxHarmonicaTranspose"
        :max="maxHarmonicaTranspose"
        :value="tuning.semitones"
        @input="transpose"
        @blur="transpose"
        @keydown.enter="($event.target as HTMLInputElement).blur()"
      />
      <span>{{ tr('compositionActions.semitones') }}</span>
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
