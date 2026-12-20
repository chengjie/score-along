<script setup lang="ts">
import { vReference } from '../referencePress'
import { computed, ref, watch } from 'vue'
import type { KeyLights } from '../learning/instruments'
import { label } from '../music'
const props = defineProps<{
  target: number
  lights?: KeyLights | null
  shortcuts?: readonly string[]
  held?: readonly number[]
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
function windowBase(target: number) {
  if (target >= 60 && target <= 84) return 60
  return Math.max(36, Math.min(84, 12 * Math.floor(target / 12)))
}
const base = ref(windowBase(props.target))
function shiftOctave(delta: -1 | 1) {
  const next = base.value + 12 * delta
  if (next < 36 || next > 84) return
  base.value = next
  emit('select', next)
}
defineExpose({ base, shiftOctave })

const shortcut = (m: number) => props.shortcuts?.[m - base.value]
watch(
  () => props.target,
  (m) => {
    if (m < base.value || m > base.value + 24) base.value = windowBase(m)
  },
)
watch(
  () => props.lights?.expected,
  (notes) => {
    if (notes?.some((n) => n < base.value || n > base.value + 24))
      base.value = windowBase(Math.min(...notes))
  },
)
const white = (m: number) => [0, 2, 4, 5, 7, 9, 11].includes(m % 12)
const keys = computed(() => Array.from({ length: 25 }, (_, i) => base.value + i))
const whites = computed(() => keys.value.filter(white))
</script>
<template>
  <div class="keys" :class="{ mapped: shortcuts?.length }" aria-label="钢琴键盘">
    <button
      v-for="m in whites"
      :key="m"
      :class="keyState(m)"
      :aria-label="label(m)"
      :aria-keyshortcuts="shortcut(m)"
      :aria-pressed="!!held?.includes(m) || (lights ? lights.down.includes(m) : m === target)"
      v-reference="() => emit('select', m)"
    >
      <kbd v-if="shortcut(m)" aria-hidden="true">{{ shortcut(m) }}</kbd>
      {{ label(m) }}
    </button>
    <button
      v-for="m of keys.filter((k) => !white(k))"
      :key="m"
      :aria-label="label(m)"
      :aria-keyshortcuts="shortcut(m)"
      :title="label(m)"
      class="black"
      :class="keyState(m)"
      :aria-pressed="!!held?.includes(m) || (lights ? lights.down.includes(m) : m === target)"
      :style="{ left: ((whites.indexOf(m - 1) + 1) * 100) / 15 + '%' }"
      v-reference="() => emit('select', m)"
    >
      <kbd v-if="shortcut(m)" aria-hidden="true">{{ shortcut(m) }}</kbd>
    </button>
  </div>
  <div class="switch octave">
    <button
      :disabled="base <= 36"
      :aria-keyshortcuts="shortcuts?.length ? '-' : undefined"
      @click="shiftOctave(-1)"
    >
      <kbd v-if="shortcuts?.length" aria-hidden="true">−</kbd>低八度
    </button>
    <span>{{ label(base) }} – {{ label(base + 24) }}</span>
    <button
      :disabled="base >= 84"
      :aria-keyshortcuts="shortcuts?.length ? '=' : undefined"
      @click="shiftOctave(1)"
    >
      高八度<kbd v-if="shortcuts?.length" aria-hidden="true">=</kbd>
    </button>
  </div>
</template>
<style scoped>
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
</style>
