<script setup lang="ts">
import { computed } from 'vue'
import { AudioLines, ChevronLeft, ChevronRight } from '@lucide/vue'
import { numbered } from '../learning/notation'
import type { Step } from '../learning/score'

// Compact controls for the selected note. The parent editor owns the score,
// selection, undo stack, draft and save workflow in every entry path.
const props = defineProps<{
  step: Step
  tonicOctave: 4 | 5
  first: boolean
  last: boolean
}>()
const emit = defineEmits<{
  move: [direction: number]
  degree: [degree: number]
  shift: [semitones: number]
  hear: []
}>()
const current = computed(() => numbered(props.step, props.tonicOctave))
</script>
<template>
  <div class="degree-row" role="group" aria-label="单音快捷编辑">
    <button @click="emit('move', -1)" :disabled="first" aria-label="上一个音" title="上一个音 · ←">
      <ChevronLeft :size="15" />
    </button>
    <button @click="emit('move', 1)" :disabled="last" aria-label="下一个音" title="下一个音 · →">
      <ChevronRight :size="15" />
    </button>
    <i />
    <button
      v-for="n in 7"
      :key="n"
      :aria-label="'音级 ' + n"
      :aria-pressed="current.text === String(n)"
      @click="emit('degree', n)"
    >
      {{ n }}
    </button>
    <button
      aria-label="休止符"
      :aria-pressed="step.midi === null"
      :disabled="!!step.chord?.length"
      @click="emit('degree', 0)"
    >
      0
    </button>
    <i />
    <button
      aria-label="降低八度"
      :disabled="step.midi === null || step.midi < 12"
      @click="emit('shift', -12)"
    >
      低八度
    </button>
    <button
      aria-label="升高八度"
      :disabled="step.midi === null || step.midi > 115"
      @click="emit('shift', 12)"
    >
      高八度
    </button>
    <button class="listen-note" :disabled="step.midi === null" @click="emit('hear')">
      <AudioLines :size="15" />试听此音
    </button>
  </div>
</template>
<style scoped>
.degree-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-top: 1px solid var(--line);
}
button {
  gap: 5px;
  font-size: 13px;
  padding: 0 9px;
  min-height: var(--control-height);
  min-width: 34px;
  border-radius: var(--control-radius);
  background: var(--surface);
  border: 1px solid var(--line);
}
button:hover:enabled,
button[aria-pressed='true'] {
  background: var(--sea);
  color: var(--green);
  border-color: color-mix(in srgb, var(--accent) 45%, var(--line));
}
i {
  height: 20px;
  width: 1px;
  margin: 0 4px;
  background: var(--line);
}
.listen-note {
  margin-left: auto;
}
</style>
