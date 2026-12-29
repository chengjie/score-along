<script setup lang="ts">
import { tr } from '../i18n'
import { vReference } from '../referencePress'
import { computed, ref, watch } from 'vue'
import type { KeyLights } from '../learning/instruments'
import { firstPianoBase, lastPianoBase, pianoBase, pianoWindow } from '../learning/instrumentKeys'
import { pianoHigh, pianoLayout, pianoLow, pianoNotes } from '../learning/piano'
import { label } from '../music'
const props = defineProps<{
  target: number
  lights?: KeyLights | null
  mapped?: boolean
  held?: readonly number[]
  compact?: boolean
  disabled?: boolean
}>()
function keyState(m: number) {
  const state = props.lights
  return {
    selected: state ? state.expected.includes(m) : props.target === m,
    pressed: state?.down.includes(m),
    sustained: state?.held.includes(m),
    held: props.held?.includes(m),
  }
}
const emit = defineEmits<{ select: [midi: number] }>()
const full = ref(false)
const base = ref(pianoBase(props.target < 0 ? 60 : props.target))
const range = computed(() => pianoWindow(base.value))
const layout = computed(() => {
  const { low, high } = range.value
  return pianoLayout(full.value ? pianoNotes : pianoNotes.slice(low - pianoLow, high - pianoLow + 1))
})
const keyCount = computed(() => layout.value.keys.length)
function shiftOctave(delta: -1 | 1, select = true) {
  const next = base.value + 12 * delta
  if (next < firstPianoBase || next > lastPianoBase) return
  base.value = next
  if (select) emit('select', next)
}
defineExpose({ base, shiftOctave, keyCount })

const shortcut = (m: number) => (props.mapped ? range.value.keys[m - range.value.low] : undefined)
const outside = (m: number) => m < range.value.low || m > range.value.high
watch(
  () => props.target,
  (m) => {
    if (m >= 0 && outside(m)) base.value = pianoBase(m)
  },
)
watch(
  () => props.lights?.expected,
  (notes) => {
    if (notes?.some(outside)) base.value = pianoBase(Math.min(...notes), Math.max(...notes))
  },
  { immediate: true },
)
</script>
<template>
  <div class="keys" :class="{ mapped, full }" :aria-label="tr('keyboard.pianoKeyboard')">
    <button
      v-for="{ midi: m, number, black, offset } in layout.keys"
      :key="m"
      :disabled="disabled"
      :class="[{ black }, keyState(m)]"
      :aria-label="label(m)"
      :aria-keyshortcuts="shortcut(m)"
      :aria-pressed="!!held?.includes(m) || (lights ? lights.down.includes(m) : m === target)"
      :title="tr('keyboard.keyAt', { note: label(m), n: number })"
      :style="
        black
          ? { left: (offset * 100) / layout.whiteCount + '%', width: 62 / layout.whiteCount + '%' }
          : undefined
      "
      v-reference="() => emit('select', m)"
    >
      <kbd v-if="shortcut(m)" aria-hidden="true">{{ shortcut(m) }}</kbd>
      <span
        v-if="
          !black &&
          (compact
            ? !mapped && (m === pianoLow || m % 12 === 0)
            : !full || m === pianoLow || m % 12 === 0)
        "
        >{{ label(m) }}</span
      >
    </button>
  </div>
  <div v-if="!compact" class="piano-controls">
    <div class="switch octave">
      <span v-if="full && !mapped">{{ label(pianoLow) }} – {{ label(pianoHigh) }}</span>
      <template v-else>
        <button
          :disabled="base <= firstPianoBase"
          :aria-keyshortcuts="mapped ? '-' : undefined"
          @click="shiftOctave(-1)"
        >
          <kbd v-if="mapped" aria-hidden="true">−</kbd>{{ tr('compositionPiano.octaveDown') }}
        </button>
        <span
          >{{ full ? tr('keyboard.shortcut') : '' }}{{ label(range.low) }} –
          {{ label(range.high) }}</span
        >
        <button
          :disabled="base >= lastPianoBase"
          :aria-keyshortcuts="mapped ? '=' : undefined"
          @click="shiftOctave(1)"
        >
          {{ tr('compositionPiano.octaveUp') }}<kbd v-if="mapped" aria-hidden="true">=</kbd>
        </button>
      </template>
    </div>
    <div class="switch">
      <button
        :aria-pressed="full"
        :class="{ on: full }"
        :title="full ? tr('keyboard.showFewerKeys') : tr('keyboard.showFullPianoA0C8')"
        @click="full = !full"
      >
        {{ tr('keyboard.label88Keys') }}
      </button>
    </div>
  </div>
</template>
<style scoped>
.piano-controls {
  display: flex;
  align-items: stretch;
  justify-content: center;
  gap: 10px;
  margin-bottom: 8px;
}
/* Keep the 88-key toggle in place as the range and shortcuts change. */
.octave {
  display: grid;
  grid-template-columns: 1fr 138px 1fr;
  width: 350px;
  min-height: 42px;
}
.octave span {
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.octave span:only-child {
  grid-column: 1/-1;
}
.keys button {
  min-width: 0;
}
.keys button:focus-visible {
  outline-offset: -3px;
}
.mapped button:not(.black) {
  flex-direction: column;
  justify-content: flex-end;
  align-items: center;
  padding-bottom: 12px;
  gap: 4px;
  font-size: 12px;
  line-height: 15px;
}
kbd {
  display: inline-grid;
  place-items: center;
  border-radius: 5px;
  border: 1px solid #cac9d7;
  min-width: 0;
  width: 22px;
  height: 20px;
  padding: 0;
  background: #f8f8fd;
  color: #3d3958;
  box-shadow: 0 1px 0 #aaa8ba;
  font:
    650 12px/1 -apple-system,
    sans-serif;
  pointer-events: none;
}
.black kbd {
  width: min(22px, 85%);
  color: #f8f6ff;
  background: #363744;
  border-color: #636576;
  box-shadow: 0 1px 0 #080919;
}
.mapped button.held:not(.pressed, .sustained) {
  background: linear-gradient(#8b73f8, #d3c6ff);
  color: #231744;
  box-shadow: inset 0 -4px #7354da;
  transition: none;
}
.mapped button.held kbd {
  background: #372268;
  color: #fff;
  border-color: #7050bd;
  box-shadow: none;
}
/* Keep MIDI status marks separate from the computer keycaps. */
.mapped button:not(.black):is(.pressed, .sustained)::after {
  bottom: 53px;
  line-height: 12px;
}
.octave kbd {
  background: transparent;
  color: inherit;
  border-color: currentColor;
  box-shadow: none;
  width: 18px;
  height: 17px;
}
.keys.full {
  container-type: inline-size;
}
.keys.full button {
  border-radius: 0 0 3px 3px;
  font-size: 10px;
}
.keys.full button:not(.black) {
  position: relative;
  border-width: 0 1px 0 0;
  padding-bottom: 34px;
}
.full button span {
  position: absolute;
  bottom: 11px;
  left: 50%;
  transform: translateX(-50%);
  font-weight: 650;
}
.full button kbd {
  width: 100%;
  font-size: clamp(8px, 1.3cqi, 11px);
  border: 0;
  border-radius: 2px;
  background: #e5ddff;
  box-shadow: none;
}
.full button.black kbd {
  background: #4e4771;
  font-size: clamp(7px, 1.1cqi, 10px);
}
.full button:is(.pressed, .sustained)::after {
  font-size: clamp(8px, 1.2cqi, 11px);
}
@container (width < 780px) {
  .full button span {
    font-size: 8px;
  }
}
</style>
