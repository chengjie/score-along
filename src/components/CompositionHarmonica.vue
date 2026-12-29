<script setup lang="ts">
import { tr } from '../i18n'
import { computed } from 'vue'
import { ArrowDown, ArrowUp } from '@lucide/vue'
import { reedRows, type InstrumentNote } from '../learning/compositionInstruments'
import { blowKeys, drawKeys } from '../learning/instrumentKeys'
import { label, reedText, type Reed } from '../music'
import { vReference } from '../referencePress'

const props = defineProps<{
  target: number
  selected?: Reed
  navigation?: Reed
  slide: boolean
  topD: boolean
  mapped: boolean
  disabled: boolean
}>()
const emit = defineEmits<{ play: [note: InstrumentNote] }>()
const rows = computed(() => reedRows(props.slide, props.topD))
function shortcut(r: Reed) {
  return props.mapped ? (r.draw ? drawKeys : blowKeys)[r.hole - 1] : undefined
}
</script>

<template>
  <div
    class="composition-harmonica"
    role="group"
    :aria-label="tr('compositionHarmonica.label12HoleChromaticHarmonica')"
  >
    <div v-for="(row, i) in rows" :key="i" class="breath" :class="{ draw: i === 1 }">
      <span
        ><component :is="i ? ArrowDown : ArrowUp" :size="17" />{{
          i ? tr('compositionHarmonica.draw') : tr('compositionHarmonica.blow')
        }}</span
      >
      <button
        v-for="{ midi, reed, alternate } in row"
        :key="reed.hole"
        :class="{
          match: target === midi,
          alternate: target === alternate,
          picked:
            selected?.hole === reed.hole && selected.draw === reed.draw && selected.slide === slide,
          cursor: mapped && navigation?.hole === reed.hole && navigation.draw === reed.draw,
        }"
        :aria-label="
          tr('compositionHarmonica.holeLabel', {
            v0: reed.hole,
            v1: i ? tr('compositionHarmonica.draw') : tr('compositionHarmonica.blow'),
          })
        "
        :title="
          tr(slide ? 'compositionHarmonica.slideOut' : 'compositionHarmonica.slideIn', {
            v0: reedText(reed),
            v1: label(midi),
            v2: label(alternate),
          })
        "
        :aria-keyshortcuts="shortcut(reed)"
        :disabled="disabled"
        v-reference="() => emit('play', { midi, reed })"
      >
        {{ reed.hole }}<kbd v-if="mapped">{{ shortcut(reed) }}</kbd>
      </button>
    </div>
  </div>
</template>

<style scoped>
.composition-harmonica {
  flex: 1;
  display: grid;
  grid-template-rows: repeat(2, minmax(0, 1fr));
  min-height: 0;
  gap: 8px;
  width: min(100%, 1160px);
  margin: 10px auto;
  padding-inline: 12px;
}
.breath {
  --breath: #c2abff;
  display: grid;
  grid-template-columns: minmax(max-content, 1.2fr) repeat(12, minmax(0, 1fr));
  gap: 8px;
}
.draw {
  --breath: #ffd08c;
}
.breath span,
.breath button {
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  gap: 4px;
  font-size: 16px;
  line-height: 1;
  font-weight: 600;
}
.breath button {
  background: color-mix(in srgb, var(--breath) 18%, var(--panel));
  border: 1px solid color-mix(in srgb, var(--breath) 28%, var(--line));
}
.breath span,
.breath .picked {
  background: var(--breath);
  color: #21192f;
}
.breath :is(.match, button:enabled:hover, .alternate) {
  border-color: color-mix(in srgb, var(--breath) 68%, var(--ink));
  border-width: 2px;
}
.breath .alternate {
  border-style: dashed;
}
.breath .cursor {
  outline: 2px solid var(--ink);
  outline-offset: 2px;
}
</style>
