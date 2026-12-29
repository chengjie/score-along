<script setup lang="ts">
import { tr } from '../i18n'
import { vReference } from '../referencePress'
import { computed } from 'vue'
import { GUITAR_TUNINGS } from '../utils/guitarTunings'
import { label } from '../music'
const props = defineProps<{
  target: number
  shortcuts?: readonly string[]
  held?: readonly { string: number; fret: number }[]
}>()
const emit = defineEmits<{ select: [midi: number] }>()
const tuning = defineModel<'standard' | 'dropD' | 'openG'>('tuning', { default: 'standard' })
const stringNo = defineModel<number>('stringNo')
const strings = computed(() => [...GUITAR_TUNINGS[tuning.value].midi].reverse())
function pick(string: number, midi: number) {
  if (stringNo.value !== undefined) stringNo.value = string
  emit('select', midi)
}
function shortcut(string: number, fret: number) {
  if (!props.shortcuts?.length) return
  const key = string === stringNo.value ? props.shortcuts[fret] : undefined
  return fret === 0 ? (key ? string + ' ' + key : String(string)) : key
}
</script>
<template>
  <div class="neck" :class="{ mapped: shortcuts?.length }">
    <div
      class="string"
      v-for="(m, i) in strings"
      :key="i"
      :class="{ current: stringNo === i + 1 }"
      :style="{ '--gauge': 0.8 + i * 0.45 + 'px' }"
    >
      <button
        v-for="n in 13"
        :key="n"
        v-reference="() => pick(i + 1, m + n - 1)"
        :aria-label="
          i + 1 + tr('compositionGuitar.str2') + (n - 1) + tr('compositionGuitar.fr') + label(m + n - 1)
        "
        :aria-keyshortcuts="shortcut(i + 1, n - 1)"
        :class="{
          selected: target === m + n - 1,
          held: held?.some((p) => p.string === i + 1 && p.fret === n - 1),
        }"
      >
        <span>{{ label(m + n - 1, false) }}</span>
      </button>
      <kbd v-if="shortcuts?.length" aria-hidden="true">{{ i + 1 }}</kbd>
    </div>
    <div class="fretnum">
      <small v-for="n in 13" :key="n">
        {{ n - 1 }}
        <kbd
          v-if="shortcuts?.[n - 1]"
          aria-hidden="true"
          :class="{ down: held?.some((p) => p.fret === n - 1) }"
          >{{ shortcuts[n - 1] }}</kbd
        >
      </small>
    </div>
  </div>
  <div class="switch octave">
    <button
      v-for="k in ['standard', 'dropD', 'openG'] as const"
      :key="k"
      @click="
        tuning = k;
        pick(6, GUITAR_TUNINGS[k].midi[0])
      "
      :class="{ on: tuning === k }"
    >
      {{
        k === 'standard' ? tr('compositionPiano.standardTuning') : k === 'dropD' ? 'Drop D' : 'Open G'
      }}
    </button>
  </div>
</template>
<style scoped>
.mapped {
  padding-left: 32px;
}
.mapped .string {
  position: relative;
}
.mapped kbd {
  display: inline-grid;
  place-items: center;
  padding: 0;
  width: 21px;
  height: 20px;
  font:
    600 12px ui-monospace,
    monospace;
  border: 1px solid #ffffff47;
  background: #ffffff14;
  color: #f2edff;
  box-shadow: 0 1px 0 #ffffff2b;
}
.string kbd {
  position: absolute;
  left: -31px;
  top: 50%;
  transform: translateY(-50%);
}
.mapped .fretnum small {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 4px;
  color: #d7cfee;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.string.current button::before {
  background: #e7daff;
  box-shadow: 0 0 5px #bbaaff;
  height: max(2px, var(--gauge));
}
.string.current button:first-child {
  box-shadow: inset 4px 0 var(--ray);
}
.mapped .current kbd,
.mapped kbd.down,
.string button.held span {
  background: #d0c0ff;
  color: #221931;
  border-color: #ede5ff;
}
.string button.held span {
  box-shadow:
    0 0 0 2px #fff,
    0 0 10px #bfa4ff;
}
</style>
