<script setup lang="ts">
import { computed } from 'vue'
import { tr, uiLabel } from '../i18n'
import type { ScoreInstrument } from '../learning/scoreGuide'

defineProps<{ names: string[]; tip?: string; hasLyrics: boolean; instrument?: ScoreInstrument }>()
const mini = computed(() => ({
  piano: [tr('scoreReaderBar.miniKeyboard'), tr('scoreReaderBar.showAn88KeyPianoBelow')],
  guitar: [tr('scoreReaderBar.miniFretboard'), tr('scoreReaderBar.showTheGuitarFretboardBelowThe')],
  harmonica: [tr('scoreReaderBar.miniHarmonica'), tr('scoreReaderBar.showA12HoleHarmonicaBelow')],
}))
const showMini = defineModel<boolean | undefined>('showMini', { default: undefined })
const lines = defineModel<boolean[]>('lines', { required: true })
const lyrics = defineModel<boolean>('lyrics', { required: true })
</script>
<template>
  <div class="notation">
    <div class="notation-parts" role="group" :aria-label="tr('scoreReaderBar.scoreDisplay')">
      <label
        v-for="(name, i) in names"
        :key="name"
        :class="{ checked: lines[i] }"
        :title="i === 2 && tip ? uiLabel(tip) : undefined"
      >
        <input
          type="checkbox"
          v-model="lines[i]"
          :disabled="lines[i] && lines.filter(Boolean).length === 1"
        />{{ uiLabel(name) }}
      </label>
      <label
        v-if="showMini !== undefined && instrument && instrument !== 'voice'"
        :class="{ checked: showMini }"
        :title="mini[instrument][1]"
      >
        <input type="checkbox" v-model="showMini" />{{ mini[instrument][0] }}
      </label>
      <label v-if="hasLyrics" :class="{ checked: lyrics }"
        ><input type="checkbox" v-model="lyrics" />{{ tr('scoreEditor.lyrics') }}</label
      >
    </div>
    <slot />
  </div>
</template>
<style scoped>
.notation,
.notation-parts,
.notation :deep(.page-group) {
  display: flex;
  align-items: center;
}
.notation {
  flex: 0 0 32px;
  gap: 10px;
  white-space: nowrap;
  font-size: 13px;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}
.notation-parts,
.notation :deep(.page-group) {
  height: 32px;
  border-radius: 9px;
  background: var(--surface);
}
.notation-parts {
  padding: 2px;
  gap: 2px;
}
.notation .notation-parts label {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 0;
  height: 28px;
  margin: 0;
  padding: 0 9px;
  border: 0;
  border-radius: 7px;
  color: var(--muted);
  font-weight: 550;
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
}
.notation-parts label:not(.checked):hover {
  background: var(--panel);
  color: var(--ink);
}
.notation .notation-parts label.checked {
  background: var(--sea);
  color: var(--green);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 32%, transparent);
}
.notation-parts label:has(:disabled) {
  cursor: default;
}
.notation input {
  cursor: inherit;
}
.notation input:disabled {
  opacity: 0.75;
}
.notation :deep(button) {
  min-width: 32px;
  height: 32px;
  padding: 0 7px;
  gap: 5px;
  border-radius: 8px;
  color: var(--ink);
  font-weight: 550;
}
.notation :deep(button:hover:enabled) {
  background: var(--sea);
  color: var(--green);
}
.notation :deep(button:disabled) {
  opacity: 0.4;
}
.notation :deep(.page-group span) {
  box-shadow:
    inset 1px 0 var(--line),
    inset -1px 0 var(--line);
  text-align: center;
  min-width: 74px;
  padding: 0 8px;
  font-weight: 550;
  line-height: 20px;
}
.notation :deep(.mode) {
  color: var(--muted);
}
@container sheetreader (max-width: 800px) {
  .notation {
    gap: 4px;
  }
  .notation .notation-parts label {
    padding-inline: 6px;
  }
  .notation :deep(button) {
    min-width: 30px;
    padding-inline: 5px;
  }
  .notation :deep(.page-group span) {
    padding: 0 5px;
    font-size: 12px;
  }
}
@container sheetreader (max-width: 680px) {
  .notation {
    font-size: 12px;
  }
  .notation .notation-parts label {
    gap: 3px;
    padding-inline: 4px;
  }
}
@container sheetreader (max-width: 660px) {
  .notation :deep(.mode) {
    font-size: 0;
    gap: 0;
  }
}
@container sheetreader (max-width: 580px) {
  .notation :deep(.page-group span) {
    display: none;
  }
  .notation :deep(button) {
    min-width: 26px;
    padding-inline: 3px;
  }
}
</style>
