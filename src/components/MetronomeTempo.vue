<script setup lang="ts">
import { tr } from '../i18n'
import { Minus, Plus } from '@lucide/vue'
import { practiceTempo } from '../learning/coach'

const props = defineProps<{ bpm: number; compact?: boolean }>()
const emit = defineEmits<{ change: [bpm: number] }>()

function change(e: Event) {
  const field = e.target as HTMLInputElement
  const value = practiceTempo(field.valueAsNumber, props.bpm)
  field.value = String(value)
  if (value !== props.bpm) emit('change', value)
}
</script>

<template>
  <div class="tempo" :class="{ compact }">
    <button
      :disabled="bpm <= 30"
      :aria-label="tr('metronomeTempo.decreaseBy1Bpm')"
      @click="emit('change', bpm - 1)"
    >
      <Minus :size="compact ? 16 : 20" />
    </button>
    <label>
      <input
        :value="bpm"
        type="number"
        min="30"
        max="200"
        step="1"
        :aria-label="tr('metronomeTempo.tempoInBpm')"
        :class="{ short: bpm < 100 }"
        @focus="($event.target as HTMLInputElement).select()"
        @keydown.enter="($event.target as HTMLInputElement).blur()"
        @change="change"
      />
      <span
        ><svg
          v-if="!compact"
          width="13"
          height="16"
          viewBox="0 0 16 20"
          fill="currentColor"
          aria-hidden="true"
        >
          <path
            d="M11 1h1.7v13.1c0 2.15-2.45 4.25-5.24 4.25-1.86 0-3.16-.95-3.16-2.45 0-2.3 2.71-4.39 5.3-4.39.54 0 1.04.08 1.4.26Z"
          /></svg
        >BPM</span
      >
    </label>
    <button
      :disabled="bpm >= 200"
      :aria-label="tr('metronomeTempo.increaseBy1Bpm')"
      @click="emit('change', bpm + 1)"
    >
      <Plus :size="compact ? 16 : 20" />
    </button>
  </div>
</template>

<style scoped>
.tempo,
label,
span {
  display: flex;
  align-items: center;
}
.tempo {
  justify-content: space-between;
  width: 250px;
  margin-inline: auto;
  color: var(--ink);
}
button {
  width: 38px;
  height: 38px;
  border-radius: 50%;
  background: var(--surface);
}
button:enabled:hover {
  color: var(--green);
  background: var(--sea);
}
label {
  gap: 5px;
}
.tempo label input[type='number'] {
  appearance: textfield;
  color: var(--ink);
  background: transparent;
  border: 0;
  padding: 0;
  text-align: right;
  border-radius: 6px;
  font: inherit;
  font-size: 48px;
  font-weight: 620;
  line-height: 1.15;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.045em;
  width: 1.95em;
}
.tempo input.short:not(:focus) {
  width: 1.35em;
}
input:focus-visible {
  outline: 2px solid var(--accent);
}
input::-webkit-inner-spin-button,
input::-webkit-outer-spin-button {
  appearance: none;
  margin: 0;
}
span {
  color: var(--muted);
  font-size: 12px;
  letter-spacing: 0.06em;
  font-weight: 600;
  margin-top: 13px;
  gap: 1px;
}
.compact {
  width: 155px;
  margin: 0;
  flex: none;
}
.compact button {
  width: 29px;
  height: 29px;
}
.compact label input[type='number'] {
  font-size: 25px;
}
.compact span {
  font-size: 10px;
  margin-top: 5px;
  letter-spacing: 0;
}
</style>
