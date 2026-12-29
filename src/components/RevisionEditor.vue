<script setup lang="ts">
import { tr } from '../i18n'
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
  <div class="degree-row" role="group" :aria-label="tr('revisionEditor.quickNoteEditor')">
    <button
      @click="emit('move', -1)"
      :disabled="first"
      :aria-label="tr('revisionEditor.previousNote')"
      :title="tr('revisionEditor.previousNote2')"
    >
      <ChevronLeft :size="15" />
    </button>
    <button
      @click="emit('move', 1)"
      :disabled="last"
      :aria-label="tr('revisionEditor.nextNote')"
      :title="tr('revisionEditor.nextNote2')"
    >
      <ChevronRight :size="15" />
    </button>
    <i />
    <button
      v-for="n in 7"
      :key="n"
      :aria-label="tr('revisionEditor.scaleDegree') + n"
      :aria-pressed="current.text === String(n)"
      @click="emit('degree', n)"
    >
      {{ n }}
    </button>
    <button
      :aria-label="tr('revisionEditor.rest')"
      :aria-pressed="step.midi === null"
      :disabled="!!step.chord?.length"
      @click="emit('degree', 0)"
    >
      0
    </button>
    <i />
    <button
      :aria-label="tr('revisionEditor.octaveDown')"
      :disabled="step.midi === null || step.midi < 12"
      @click="emit('shift', -12)"
    >
      {{ tr('compositionPiano.octaveDown') }}
    </button>
    <button
      :aria-label="tr('revisionEditor.octaveUp')"
      :disabled="step.midi === null || step.midi > 115"
      @click="emit('shift', 12)"
    >
      {{ tr('compositionPiano.octaveUp') }}
    </button>
    <button class="listen-note" :disabled="step.midi === null" @click="emit('hear')">
      <AudioLines :size="15" />{{ tr('revisionEditor.previewNote') }}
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
